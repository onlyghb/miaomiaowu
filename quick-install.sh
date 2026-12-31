#!/bin/bash
# Panda's House - 一键安装命令（简化版）

set -e

VERSION="v0.10.1"
GITHUB_REPO="${GITHUB_REPO:-onlyghb/miaomiaowu}"
VERSION_FILE=".version"
PORT_FILE=".port"

# 检测系统架构
ARCH=$(uname -m)
case "$ARCH" in
    x86_64|amd64)
        BINARY_NAME="mmw-linux-amd64"
        ;;
    aarch64|arm64)
        BINARY_NAME="mmw-linux-arm64"
        ;;
    *)
        echo "❌ 不支持的架构: $ARCH"
        echo "支持的架构: x86_64 (amd64), aarch64 (arm64)"
        exit 1
        ;;
esac

DOWNLOAD_URL="https://github.com/${GITHUB_REPO}/releases/download/${VERSION}/${BINARY_NAME}"
CHECKSUM_URL="https://github.com/${GITHUB_REPO}/releases/download/${VERSION}/checksums.txt"
DOWNLOAD_TMP_DIR=""

cleanup_download_tmp() {
    if [ -n "$DOWNLOAD_TMP_DIR" ] && [ -d "$DOWNLOAD_TMP_DIR" ]; then
        rm -rf "$DOWNLOAD_TMP_DIR"
    fi
}
trap cleanup_download_tmp EXIT

verify_checksum() {
    local binary_file="$1"
    local checksum_file="$2"
    local asset_name="$3"

    if [ ! -s "$checksum_file" ]; then
        echo "❌ checksums.txt 缺失或为空，已中止操作"
        return 1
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
        echo "❌ checksums.txt 中未找到 ${asset_name} 的有效 SHA-256 校验值，已中止操作"
        return 1
    fi

    local actual_hash
    if command -v sha256sum >/dev/null 2>&1; then
        actual_hash=$(sha256sum "$binary_file" | awk '{print tolower($1)}')
    elif command -v shasum >/dev/null 2>&1; then
        actual_hash=$(shasum -a 256 "$binary_file" | awk '{print tolower($1)}')
    else
        echo "❌ 未找到 sha256sum 或 shasum，无法校验文件完整性，已中止操作"
        return 1
    fi

    if [ "$actual_hash" != "$expected_hash" ]; then
        echo "❌ SHA-256 校验失败: 期望 ${expected_hash}，实际 ${actual_hash}"
        return 1
    fi

    echo "✓ SHA-256 校验通过"
}

download_and_verify_binary() {
    cleanup_download_tmp
    DOWNLOAD_TMP_DIR=$(mktemp -d)

    if ! wget -q --show-progress "$DOWNLOAD_URL" -O "${DOWNLOAD_TMP_DIR}/${BINARY_NAME}"; then
        echo "❌ 下载失败，请检查网络连接或版本号"
        return 1
    fi

    echo "下载并校验 checksums.txt..."
    if ! wget -q "$CHECKSUM_URL" -O "${DOWNLOAD_TMP_DIR}/checksums.txt"; then
        echo "❌ 下载 checksums.txt 失败，无法校验文件完整性，已中止操作"
        return 1
    fi

    verify_checksum "${DOWNLOAD_TMP_DIR}/${BINARY_NAME}" "${DOWNLOAD_TMP_DIR}/checksums.txt" "$BINARY_NAME"

    chmod +x "${DOWNLOAD_TMP_DIR}/${BINARY_NAME}"
    mv "${DOWNLOAD_TMP_DIR}/${BINARY_NAME}" mmw
    cleanup_download_tmp
    DOWNLOAD_TMP_DIR=""
}

# 安装函数
install() {
    echo "正在下载并安装 Panda's House $VERSION ($ARCH)..."

    # 下载并校验 SHA-256 后再替换和赋予执行权限
    download_and_verify_binary

    # 创建数据目录
    mkdir -p data

    # 保存版本信息
    echo "$VERSION" > "$VERSION_FILE"

    # 询问端口号（支持非交互式环境）
    echo ""
    if [ -t 0 ]; then
        # 交互式环境
        read -r -p "请输入端口号（默认 8080，直接回车使用默认值）: " PORT_INPUT
        if [ -z "$PORT_INPUT" ]; then
            PORT=8080
        else
            PORT="$PORT_INPUT"
        fi
    else
        # 非交互式环境，使用环境变量或默认值
        PORT="${PORT:-8080}"
        echo "使用端口: $PORT"
    fi

    # 保存端口配置
    echo "$PORT" > "$PORT_FILE"

    # 设置环境变量并运行
    export PORT="$PORT"
    nohup ./mmw > mmw.log 2>&1 &

    # 显示完成信息
    echo ""
    echo "✅ 安装完成！"
    echo ""
    echo "访问地址: http://localhost:$PORT"
    echo ""
    echo "更新版本:"
    echo "  curl -sL https://raw.githubusercontent.com/${GITHUB_REPO}/main/quick-install.sh | bash -s update"
    echo ""
    echo "卸载:"
    echo "  curl -sL https://raw.githubusercontent.com/${GITHUB_REPO}/main/quick-install.sh | bash -s uninstall"
    echo ""
}

# 更新函数
update() {
    echo "正在更新 Panda's House ($ARCH)..."
    echo ""

    # 检查是否已安装
    if [ ! -f "mmw" ]; then
        echo "❌ 未检测到已安装的 mmw，请先运行安装"
        exit 1
    fi

    # 显示当前版本
    if [ -f "$VERSION_FILE" ]; then
        CURRENT_VERSION=$(cat "$VERSION_FILE")
        echo "当前版本: $CURRENT_VERSION"
    fi
    echo "目标版本: $VERSION ($ARCH)"
    echo ""

    # 查找并停止运行中的进程
    if pgrep -f "./mmw" > /dev/null; then
        echo "停止运行中的服务..."
        pkill -f "./mmw" || true
        sleep 2
    fi

    # 备份当前版本
    if [ -f "mmw" ]; then
        echo "备份当前版本..."
        cp mmw mmw.bak
    fi

    # 下载并校验新版本（校验失败时不覆盖现有 mmw）
    echo "下载新版本..."
    download_and_verify_binary

    # 保存版本信息
    echo "$VERSION" > "$VERSION_FILE"

    # 询问端口号（支持非交互式环境）
    echo ""
    # 尝试读取之前保存的端口号
    SAVED_PORT=""
    if [ -f "$PORT_FILE" ]; then
        SAVED_PORT=$(cat "$PORT_FILE")
    fi

    if [ -t 0 ]; then
        # 交互式环境
        if [ -n "$SAVED_PORT" ]; then
            read -r -p "请输入端口号（默认 $SAVED_PORT，直接回车使用默认值）: " PORT_INPUT
            if [ -z "$PORT_INPUT" ]; then
                PORT="$SAVED_PORT"
            else
                PORT="$PORT_INPUT"
            fi
        else
            read -r -p "请输入端口号（默认 8080，直接回车使用默认值）: " PORT_INPUT
            if [ -z "$PORT_INPUT" ]; then
                PORT=8080
            else
                PORT="$PORT_INPUT"
            fi
        fi
    else
        # 非交互式环境，使用环境变量或默认值
        PORT="${PORT:-${SAVED_PORT:-8080}}"
        echo "使用端口: $PORT"
    fi

    # 保存端口配置
    echo "$PORT" > "$PORT_FILE"

    # 设置环境变量并运行
    export PORT="$PORT"
    nohup ./mmw > mmw.log 2>&1 &

    echo ""
    echo "✅ 更新完成！"
    echo ""
    echo "📦 版本: $VERSION"
    echo "🌐 访问地址: http://localhost:$PORT"
    echo ""
    echo "运行服务:"
    echo "  PORT=$PORT ./mmw"
    echo ""
    echo "后台运行:"
    echo "  PORT=$PORT nohup ./mmw > mmw.log 2>&1 &"
    echo ""
    echo "如遇问题可回滚到备份版本:"
    echo "  mv mmw.bak mmw"
    echo ""
}

# 卸载函数
uninstall() {
    echo "正在卸载 Panda's House..."
    echo ""

    # 检查是否已安装
    if [ ! -f "mmw" ]; then
        echo "❌ 未检测到已安装的 mmw"
        exit 1
    fi

    # 显示当前版本
    if [ -f "$VERSION_FILE" ]; then
        CURRENT_VERSION=$(cat "$VERSION_FILE")
        echo "当前版本: $CURRENT_VERSION"
        echo ""
    fi

    # 查找并停止运行中的进程
    if pgrep -f "./mmw" > /dev/null; then
        echo "停止运行中的服务..."
        pkill -f "./mmw" || true
        sleep 2
        echo "✓ 服务已停止"
        echo ""
    fi

    # 询问是否保留配置和数据
    if [ -t 0 ]; then
        # 交互式环境
        echo "是否保留配置和数据？"
        echo "  1) 完全删除（删除所有文件和数据）"
        echo "  2) 保留数据（保留 data 目录和订阅文件）"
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
            echo "保留数据模式"
        else
            echo "完全删除模式"
        fi
    fi
    echo ""

    # 删除主程序和版本文件
    echo "删除程序文件..."
    rm -f mmw mmw.bak "$VERSION_FILE" "$PORT_FILE" mmw.log
    echo "✓ 程序文件已删除"
    echo ""

    # 根据选择删除或保留数据
    if [ "$KEEP_DATA" = "false" ]; then
        echo "删除数据和配置..."
        rm -rf data/ subscribes/
        echo "✓ 数据和配置已删除"
        echo ""
        echo "✅ 卸载完成！所有文件已删除"
    else
        echo "保留数据目录: data/"
        echo "保留订阅目录: subscribes/"
        echo ""
        echo "✅ 卸载完成！配置和数据已保留"
        echo ""
        echo "如需重新安装:"
        echo "  curl -sL https://raw.githubusercontent.com/${GITHUB_REPO}/main/quick-install.sh | bash"
    fi
    echo ""
}

# 主函数
main() {
    if [ "${1:-}" = "update" ]; then
        update
    elif [ "${1:-}" = "uninstall" ]; then
        uninstall
    else
        install
    fi
}

# 运行主函数
main "$@"
