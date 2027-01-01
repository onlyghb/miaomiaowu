#!/bin/bash

# Panda's House - 流量监控管理系统 安装脚本
# 适用于 Debian/Ubuntu Linux 系统

set -e

# 配置
DEFAULT_VERSION="v0.10.1"
VERSION="${VERSION:-}"
UPDATE_CHANNEL="${UPDATE_CHANNEL:-stable}"
GITHUB_REPO="${GITHUB_REPO:-onlyghb/pandahouse}"
BINARY_NAME=""  # 将根据架构自动设置
INSTALL_DIR="/usr/local/bin"
SERVICE_NAME="mmw"
DATA_DIR="/etc/mmw"
CONFIG_DIR="/etc/mmw"
DOWNLOAD_TMP_DIR=""

# 颜色输出
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m' # No Color

echo_info() {
    echo -e "${GREEN}[INFO]${NC} $1"
}

echo_warn() {
    echo -e "${YELLOW}[WARN]${NC} $1"
}

echo_error() {
    echo -e "${RED}[ERROR]${NC} $1"
}

# 检查是否为 root 用户
check_root() {
    if [ "$EUID" -ne 0 ]; then
        echo_error "请使用 root 权限运行此脚本"
        echo_info "使用命令: sudo bash install.sh"
        exit 1
    fi
}

# 检查系统架构
check_architecture() {
    ARCH=$(uname -m)
    echo_info "检测到系统架构: $ARCH"

    case "$ARCH" in
        x86_64|amd64)
            BINARY_NAME="mmw-linux-amd64"
            echo_info "使用 AMD64 版本"
            ;;
        aarch64|arm64)
            BINARY_NAME="mmw-linux-arm64"
            echo_info "使用 ARM64 版本"
            ;;
        *)
            echo_error "不支持的架构: $ARCH"
            echo_error "支持的架构: x86_64 (amd64), aarch64 (arm64)"
            exit 1
            ;;
    esac
}

# 安装依赖
install_dependencies() {
    echo_info "检查并安装依赖..."
    apt-get update -qq
    apt-get install -y wget curl systemd >/dev/null 2>&1
}

cleanup_download_tmp() {
    if [ -n "$DOWNLOAD_TMP_DIR" ] && [ -d "$DOWNLOAD_TMP_DIR" ]; then
        rm -rf "$DOWNLOAD_TMP_DIR"
    fi
}
trap cleanup_download_tmp EXIT

# 校验端口号必须为 1-65535 的纯数字
validate_port() {
    local port="$1"
    if [[ ! "$port" =~ ^[0-9]+$ ]] || [ "$((10#$port))" -lt 1 ] || [ "$((10#$port))" -gt 65535 ]; then
        echo_error "无效端口号: ${port}（必须为 1-65535 之间的整数）"
        exit 1
    fi
}

# 通过 HTTP 重定向探测最新稳定版 tag（避免触发未认证 GitHub API 限流）
probe_latest_stable_tag() {
    local latest_url="https://github.com/${GITHUB_REPO}/releases/latest"
    local location=""

    if command -v curl >/dev/null 2>&1; then
        location=$(curl -sI --connect-timeout 10 --max-time 20 "$latest_url" 2>/dev/null \
            | awk 'BEGIN{IGNORECASE=1} /^location:/ {sub(/\r$/, "", $2); print $2; exit}')
    elif command -v wget >/dev/null 2>&1; then
        location=$(wget --spider --max-redirect=0 --timeout=20 -S "$latest_url" 2>&1 \
            | awk 'BEGIN{IGNORECASE=1} /^[[:space:]]*location:/ {sub(/\r$/, "", $2); print $2; exit}')
    fi

    if [[ "$location" =~ /releases/tag/([^/?#]+)$ ]]; then
        printf '%s\n' "${BASH_REMATCH[1]}"
        return 0
    fi
    return 1
}

# 检查指定 tag 的 checksums.txt 是否可访问
release_tag_exists() {
    local tag="$1"
    local check_url="https://github.com/${GITHUB_REPO}/releases/download/${tag}/checksums.txt"

    if command -v curl >/dev/null 2>&1; then
        curl -fsIL --connect-timeout 10 --max-time 20 "$check_url" >/dev/null 2>&1
    elif command -v wget >/dev/null 2>&1; then
        wget --spider --timeout=20 -q "$check_url" >/dev/null 2>&1
    else
        return 1
    fi
}

# 根据 VERSION / UPDATE_CHANNEL 解析目标发布标签
resolve_version() {
    if [ -n "$VERSION" ]; then
        echo_info "使用指定版本: $VERSION"
        return 0
    fi

    local channel
    channel=$(printf '%s' "$UPDATE_CHANNEL" | tr '[:upper:]' '[:lower:]')
    case "$channel" in
        rolling)
            VERSION="latest-main"
            echo_info "使用滚动通道 (rolling): $VERSION"
            return 0
            ;;
        stable|"")
            ;;
        *)
            echo_warn "未知更新通道 '${UPDATE_CHANNEL}'，将回退到 stable 通道"
            ;;
    esac

    local resolved=""
    if resolved=$(probe_latest_stable_tag); then
        VERSION="$resolved"
        echo_info "已解析最新稳定版本: $VERSION"
        return 0
    fi

    if [ -n "$DEFAULT_VERSION" ] && release_tag_exists "$DEFAULT_VERSION"; then
        VERSION="$DEFAULT_VERSION"
        echo_info "使用默认稳定版本: $VERSION"
        return 0
    fi

    VERSION="latest-main"
    echo_warn "仓库 ${GITHUB_REPO} 尚未发布正式稳定版（v*），已自动回退到滚动预发布版本: ${VERSION}"
}

# 校验已下载文件的 SHA-256
verify_checksum() {
    local binary_file="$1"
    local checksum_file="$2"
    local asset_name="$3"

    if [ ! -s "$checksum_file" ]; then
        echo_error "checksums.txt 缺失或为空，已中止安装"
        exit 1
    fi

    local expected_hash
    expected_hash=$(awk -v target="$asset_name" '
        /^[[:space:]]*#/ || NF < 2 { next }
        {
            name = $2
            sub(/^\*/, "", name)
            sub(/^\.\//, "", name)
            sub(/^.*\//, "", name)
            if (name == target) {
                print tolower($1)
                exit
            }
        }
    ' "$checksum_file")

    if [[ ! "$expected_hash" =~ ^[0-9a-f]{64}$ ]]; then
        echo_error "checksums.txt 中未找到 ${asset_name} 的有效 SHA-256 校验值，已中止安装"
        exit 1
    fi

    local actual_hash
    if command -v sha256sum >/dev/null 2>&1; then
        actual_hash=$(sha256sum "$binary_file" | awk '{print tolower($1)}')
    elif command -v shasum >/dev/null 2>&1; then
        actual_hash=$(shasum -a 256 "$binary_file" | awk '{print tolower($1)}')
    else
        echo_error "未找到 sha256sum 或 shasum，无法校验文件完整性，已中止安装"
        exit 1
    fi

    if [ "$actual_hash" != "$expected_hash" ]; then
        echo_error "SHA-256 校验失败: 期望 ${expected_hash}，实际 ${actual_hash}"
        exit 1
    fi

    echo_info "SHA-256 校验通过"
}

# 下载并校验二进制文件
download_binary() {
    echo_info "下载 $SERVICE_NAME $VERSION..."
    DOWNLOAD_URL="https://github.com/${GITHUB_REPO}/releases/download/${VERSION}/${BINARY_NAME}"
    CHECKSUM_URL="https://github.com/${GITHUB_REPO}/releases/download/${VERSION}/checksums.txt"

    cleanup_download_tmp
    DOWNLOAD_TMP_DIR=$(mktemp -d)

    if ! wget -q --show-progress "$DOWNLOAD_URL" -O "${DOWNLOAD_TMP_DIR}/${BINARY_NAME}"; then
        echo_error "下载失败，请检查网络连接或版本号"
        exit 1
    fi

    echo_info "下载并校验 checksums.txt..."
    if ! wget -q "$CHECKSUM_URL" -O "${DOWNLOAD_TMP_DIR}/checksums.txt"; then
        echo_error "下载 checksums.txt 失败，无法校验文件完整性，已中止安装"
        exit 1
    fi

    verify_checksum "${DOWNLOAD_TMP_DIR}/${BINARY_NAME}" "${DOWNLOAD_TMP_DIR}/checksums.txt" "$BINARY_NAME"
    echo_info "下载并校验完成"
}

# 安装二进制文件
install_binary() {
    echo_info "安装二进制文件..."
    chmod +x "${DOWNLOAD_TMP_DIR}/${BINARY_NAME}"
    mv "${DOWNLOAD_TMP_DIR}/${BINARY_NAME}" "$INSTALL_DIR/$SERVICE_NAME"
    cleanup_download_tmp
    DOWNLOAD_TMP_DIR=""
    echo_info "已安装到 $INSTALL_DIR/$SERVICE_NAME"
}

# 创建数据目录
create_directories() {
    echo_info "创建数据目录..."
    mkdir -p "$DATA_DIR"
    mkdir -p "$CONFIG_DIR"
    chmod 755 "$DATA_DIR"
    chmod 755 "$CONFIG_DIR"
}

# 创建 systemd 服务
create_systemd_service() {
    echo_info "创建 systemd 服务..."

    # 询问端口号（支持非交互式环境）
    echo ""
    if [ -t 0 ]; then
        # 交互式环境，可以读取用户输入
        read -r -p "请输入端口号（默认 8080，直接回车使用默认值）: " PORT_INPUT
        if [ -z "$PORT_INPUT" ]; then
            PORT_INPUT=8080
        fi
    else
        # 非交互式环境（如管道），使用默认值
        PORT_INPUT="${PORT:-8080}"
        echo_info "使用端口: $PORT_INPUT"
    fi
    validate_port "$PORT_INPUT"

    cat > "/etc/systemd/system/${SERVICE_NAME}.service" <<EOF
[Unit]
Description=Panda's House - 个人订阅管理系统
After=network.target
Wants=network-online.target

[Service]
Type=simple
User=root
WorkingDirectory=$DATA_DIR
ExecStart=$INSTALL_DIR/$SERVICE_NAME
Restart=always
RestartSec=5
StandardOutput=journal
StandardError=journal
SyslogIdentifier=$SERVICE_NAME

# 环境变量
Environment="PORT=$PORT_INPUT"
Environment="DATABASE_PATH=$DATA_DIR/traffic.db"
Environment="LOG_LEVEL=info"

# 安全选项
NoNewPrivileges=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
EOF

    systemctl daemon-reload
    echo_info "systemd 服务已创建（端口: $PORT_INPUT）"
}

# 启动服务
start_service() {
    echo_info "启动服务..."
    systemctl enable "${SERVICE_NAME}.service"
    systemctl start "${SERVICE_NAME}.service"
    sleep 2

    if systemctl is-active --quiet "${SERVICE_NAME}.service"; then
        echo_info "服务启动成功！"
        return 0
    else
        echo_error "服务启动失败"
        return 1
    fi
}

# 显示状态
show_status() {
    # 从 systemd 服务文件中读取端口号
    CONFIGURED_PORT=$(grep "Environment=\"PORT=" "/etc/systemd/system/${SERVICE_NAME}.service" | sed 's/.*PORT=\([0-9]*\).*/\1/')
    CONFIGURED_PORT="${CONFIGURED_PORT:-8080}"

    echo ""
    echo "======================================"
    echo_info "Panda's House 安装完成！"
    echo "======================================"
    echo ""
    echo "📦 安装位置: $INSTALL_DIR/$SERVICE_NAME"
    echo "💾 数据目录: $DATA_DIR"
    echo "🌐 访问地址: http://$(hostname -I | awk '{print $1}'):$CONFIGURED_PORT"
    echo ""
    echo "常用命令:"
    echo "  启动服务: systemctl start $SERVICE_NAME"
    echo "  停止服务: systemctl stop $SERVICE_NAME"
    echo "  重启服务: systemctl restart $SERVICE_NAME"
    echo "  查看状态: systemctl status $SERVICE_NAME"
    echo "  查看日志: journalctl -u $SERVICE_NAME -f"
    echo "  更新版本: curl -sL https://raw.githubusercontent.com/${GITHUB_REPO}/main/install.sh | sudo bash -s update"
    echo "  卸载服务: curl -sL https://raw.githubusercontent.com/${GITHUB_REPO}/main/install.sh | sudo bash -s uninstall"
    echo ""
    echo "⚠️  首次访问需要完成初始化配置"
    echo ""
}

# 更新服务
update_service() {
    echo_info "开始更新 Panda's House..."
    echo ""

    # 检查服务是否已安装
    if [ ! -f "$INSTALL_DIR/$SERVICE_NAME" ]; then
        echo_error "未检测到已安装的服务，请先使用安装模式"
        exit 1
    fi

    # 显示当前版本
    if [ -f "$DATA_DIR/.version" ]; then
        CURRENT_VERSION=$(cat "$DATA_DIR/.version")
        echo_info "当前版本: $CURRENT_VERSION"
    fi
    # 询问并校验端口号（在停止服务前完成校验，避免非法端口导致服务中断或损坏 systemd 配置）
    CURRENT_PORT=$(grep "Environment=\"PORT=" "/etc/systemd/system/${SERVICE_NAME}.service" 2>/dev/null | sed 's/.*PORT=\([0-9]*\).*/\1/' || true)
    CURRENT_PORT="${CURRENT_PORT:-8080}"
    echo ""
    if [ -t 0 ]; then
        # 交互式环境
        read -r -p "请输入端口号（默认 $CURRENT_PORT，直接回车使用默认值）: " PORT_INPUT
        if [ -z "$PORT_INPUT" ]; then
            PORT_INPUT="$CURRENT_PORT"
        fi
    else
        # 非交互式环境，保持当前端口或使用环境变量
        PORT_INPUT="${PORT:-$CURRENT_PORT}"
        echo_info "使用端口: $PORT_INPUT"
    fi
    validate_port "$PORT_INPUT"

    # 解析目标版本并在临时目录中下载与校验（服务继续保持运行）
    resolve_version
    echo_info "目标版本: $VERSION"
    echo ""
    download_binary

    # 仅在下载和 SHA-256 校验通过后再停止服务并替换二进制
    echo_info "停止服务..."
    systemctl stop "${SERVICE_NAME}.service" || true

    # 备份当前二进制文件
    if [ -f "$INSTALL_DIR/$SERVICE_NAME" ]; then
        echo_info "备份当前版本..."
        cp "$INSTALL_DIR/$SERVICE_NAME" "$INSTALL_DIR/${SERVICE_NAME}.bak"
    fi

    # 替换已校验的新版本
    install_binary

    # 保存版本信息
    echo "$VERSION" > "$DATA_DIR/.version"

    # 更新 systemd 服务文件中的端口
    sed -i "s/Environment=\"PORT=[0-9]*\"/Environment=\"PORT=$PORT_INPUT\"/" "/etc/systemd/system/${SERVICE_NAME}.service"

    # 重新加载 systemd 配置
    systemctl daemon-reload

    # 启动服务
    if start_service; then
        echo ""
        echo "======================================"
        echo_info "更新完成！"
        echo "======================================"
        echo ""
        echo "📦 版本: $VERSION"
        echo "🌐 访问地址: http://$(hostname -I | awk '{print $1}'):$PORT_INPUT"
        echo ""
        echo "如遇问题可回滚到备份版本:"
        echo "  sudo systemctl stop $SERVICE_NAME"
        echo "  sudo mv $INSTALL_DIR/${SERVICE_NAME}.bak $INSTALL_DIR/$SERVICE_NAME"
        echo "  sudo systemctl start $SERVICE_NAME"
        echo ""
    else
        echo_error "更新后服务启动失败，正在回滚..."
        mv "$INSTALL_DIR/${SERVICE_NAME}.bak" "$INSTALL_DIR/$SERVICE_NAME"
        systemctl start "${SERVICE_NAME}.service"
        echo_error "已回滚到之前版本，请查看日志: journalctl -u $SERVICE_NAME -n 50"
        exit 1
    fi
}

# 卸载服务
uninstall_service() {
    echo_info "开始卸载 Panda's House..."
    echo ""

    # 检查服务是否已安装
    if [ ! -f "$INSTALL_DIR/$SERVICE_NAME" ]; then
        echo_error "未检测到已安装的服务"
        exit 1
    fi

    # 显示当前版本
    if [ -f "$DATA_DIR/.version" ]; then
        CURRENT_VERSION=$(cat "$DATA_DIR/.version")
        echo_info "当前版本: $CURRENT_VERSION"
        echo ""
    fi

    # 停止并禁用服务
    echo_info "停止并禁用服务..."
    systemctl stop "${SERVICE_NAME}.service" || true
    systemctl disable "${SERVICE_NAME}.service" || true
    echo_info "✓ 服务已停止"
    echo ""

    # 询问是否保留配置和数据
    if [ -t 0 ]; then
        # 交互式环境
        echo "是否保留配置和数据？"
        echo "  1) 完全删除（删除所有文件和数据）"
        echo "  2) 保留数据（保留 $DATA_DIR 和 $CONFIG_DIR 目录）"
        read -r -p "请选择 (1/2，默认 2): " CHOICE

        if [ "$CHOICE" = "1" ]; then
            KEEP_DATA=false
        else
            KEEP_DATA=true
        fi
    else
        # 非交互式环境，检查环境变量
        KEEP_DATA="${KEEP_DATA:-false}"
        if [ "$KEEP_DATA" != "false" ]; then
            KEEP_DATA=true
        fi
        if [ "$KEEP_DATA" = "true" ]; then
            echo_info "保留数据模式"
        else
            echo_info "完全删除模式"
        fi
    fi
    echo ""

    # 删除 systemd 服务文件
    echo_info "删除 systemd 服务..."
    rm -f "/etc/systemd/system/${SERVICE_NAME}.service"
    systemctl daemon-reload
    echo_info "✓ systemd 服务已删除"
    echo ""

    # 删除二进制文件
    echo_info "删除程序文件..."
    rm -f "$INSTALL_DIR/$SERVICE_NAME" "$INSTALL_DIR/${SERVICE_NAME}.bak"
    echo_info "✓ 程序文件已删除"
    echo ""

    # 根据选择删除或保留数据
    if [ "$KEEP_DATA" = "false" ]; then
        echo_info "删除数据和配置..."
        rm -rf "$DATA_DIR" "$CONFIG_DIR"
        echo_info "✓ 数据和配置已删除"
        echo ""
        echo "======================================"
        echo_info "卸载完成！所有文件已删除"
        echo "======================================"
    else
        echo_info "保留数据目录: $DATA_DIR"
        echo_info "保留配置目录: $CONFIG_DIR"
        echo ""
        echo "======================================"
        echo_info "卸载完成！配置和数据已保留"
        echo "======================================"
        echo ""
        echo "如需重新安装:"
        echo "  curl -sL https://raw.githubusercontent.com/${GITHUB_REPO}/main/install.sh | sudo bash"
    fi
    echo ""
}

# 主函数
main() {
    # 检查命令行参数
    if [ "${1:-}" = "update" ]; then
        echo_info "进入更新模式..."
        check_root
        check_architecture
        install_dependencies
        update_service
    elif [ "${1:-}" = "uninstall" ]; then
        echo_info "进入卸载模式..."
        check_root
        uninstall_service
    else
        echo_info "开始安装 Panda's House 个人 sing-box 订阅管理系统..."
        echo ""

        check_root
        check_architecture
        install_dependencies
        resolve_version
        download_binary
        install_binary
        create_directories
        create_systemd_service

        # 保存版本信息
        echo "$VERSION" > "$DATA_DIR/.version"

        if start_service; then
            show_status
        else
            echo_error "安装过程中出现错误，请查看日志: journalctl -u $SERVICE_NAME -n 50"
            exit 1
        fi
    fi
}

# 运行主函数
main "$@"
