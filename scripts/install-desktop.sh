#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

ICON_BASE="$HOME/.local/share/icons/hicolor"
APPS_DIR="$HOME/.local/share/applications"

mkdir -p "$ICON_BASE/512x512/apps" "$ICON_BASE/128x128/apps" "$ICON_BASE/scalable/apps" "$APPS_DIR"

cp "$ROOT_DIR/src-tauri/icons/icon.png" "$ICON_BASE/512x512/apps/dev.cinetyr.studio.png"
cp "$ROOT_DIR/src-tauri/icons/128x128.png" "$ICON_BASE/128x128/apps/dev.cinetyr.studio.png"
cp "$ROOT_DIR/public/icon.svg" "$ICON_BASE/scalable/apps/dev.cinetyr.studio.svg"

if [[ -x "$ROOT_DIR/target/release/cinetyr" ]]; then
  EXEC_BIN="$ROOT_DIR/target/release/cinetyr"
elif [[ -x "$ROOT_DIR/target/debug/cinetyr" ]]; then
  EXEC_BIN="$ROOT_DIR/target/debug/cinetyr"
else
  EXEC_BIN="$ROOT_DIR/target/debug/cinetyr"
fi

cat > "$APPS_DIR/dev.cinetyr.studio.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=Cinetyr
Comment=Non-linear cinematic and PNG sequence video compositor for KeoH Game Suite
Exec=${EXEC_BIN}
Icon=${ICON_BASE}/512x512/apps/dev.cinetyr.studio.png
Terminal=false
Categories=AudioVideo;Video;AudioVideoEditing;Graphics;
StartupWMClass=dev.cinetyr.studio
EOF

if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database "$APPS_DIR" || true
fi
if command -v gtk-update-icon-cache >/dev/null 2>&1; then
  gtk-update-icon-cache -f -t "$ICON_BASE" || true
fi

echo "Installed Cinetyr desktop entry and icons for dev.cinetyr.studio (Exec=${EXEC_BIN})"
