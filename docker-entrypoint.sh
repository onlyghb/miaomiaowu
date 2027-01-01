#!/bin/sh
set -e

# Get PUID and PGID from environment variables (default to 1000)
PUID=${PUID:-1000}
PGID=${PGID:-1000}

echo "Starting with UID: $PUID, GID: $PGID"

# Update user and group IDs if they differ from default
if [ "$PUID" != "1000" ] || [ "$PGID" != "1000" ]; then
    echo "Updating appuser UID to $PUID and GID to $PGID"

    # Remove existing user/group
    userdel appuser 2>/dev/null || true
    groupdel appuser 2>/dev/null || true

    # Create new user/group with specified IDs
    groupadd -g "$PGID" appuser
    useradd -u "$PUID" -g appuser -m appuser
fi

# Create persistent data directories under /app/data
mkdir -p /app/data /app/data/subscribes /app/data/rule_templates

# Safely migrate legacy top-level directories into /app/data without overwriting existing files
migrate_legacy_dir() {
    src="$1"
    dst="$2"
    if [ ! -d "$src" ]; then
        return 0
    fi
    if [ -z "$(ls -A "$src" 2>/dev/null)" ]; then
        return 0
    fi
    mkdir -p "$dst"
    find "$src" -mindepth 1 -print | while IFS= read -r item; do
        rel="${item#"$src"/}"
        base="$(basename "$rel")"
        case "$base" in
            .keep.yaml|*.go)
                continue
                ;;
        esac
        target="$dst/$rel"
        if [ -d "$item" ]; then
            mkdir -p "$target"
        elif [ -f "$item" ] && [ ! -e "$target" ]; then
            mkdir -p "$(dirname "$target")"
            cp -p "$item" "$target"
        fi
    done
}

migrate_legacy_dir /app/subscribes /app/data/subscribes
migrate_legacy_dir /app/rule_templates /app/data/rule_templates

echo "Fixing permissions for mounted volumes..."
chown -R appuser:appuser /app/data

# Check if an updated binary exists in the data directory (from in-app update)
UPDATED_SERVER="/app/data/server"
ORIGINAL_SERVER="/app/server"

if [ -f "$UPDATED_SERVER" ] && [ -x "$UPDATED_SERVER" ]; then
    echo "Found updated server binary at $UPDATED_SERVER, using it..."
    SERVER_BINARY="$UPDATED_SERVER"
else
    echo "Using original server binary..."
    SERVER_BINARY="$ORIGINAL_SERVER"
fi

# Set DOCKER environment variable for in-app update detection
export DOCKER=1

# Use gosu to drop privileges and run the application as appuser
echo "Starting application as appuser..."
exec gosu appuser "$SERVER_BINARY"
