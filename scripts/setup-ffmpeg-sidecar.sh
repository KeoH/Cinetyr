#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
BIN_DIR="$ROOT_DIR/src-tauri/binaries"

TRIPLE="${TAURI_TARGET_TRIPLE:-$(rustc -vV | awk '/^host:/ {print $2}')}"
if [[ -z "$TRIPLE" ]]; then
  echo "Error: Could not determine Rust host target triple." >&2
  exit 1
fi

EXT=""
if [[ "$TRIPLE" == *windows* ]]; then
  EXT=".exe"
fi

DEST="$BIN_DIR/ffmpeg-${TRIPLE}${EXT}"
mkdir -p "$BIN_DIR"

if [[ -x "$DEST" ]]; then
  echo "FFmpeg sidecar ready: $DEST"
  "$DEST" -version | head -n 1 || true
  exit 0
fi

SRC="${FFMPEG_BIN:-$(command -v ffmpeg || true)}"
if [[ -z "$SRC" || ! -x "$SRC" ]]; then
  echo "Error: ffmpeg executable not found. Set FFMPEG_BIN or install ffmpeg." >&2
  exit 1
fi

cp "$SRC" "$DEST"
chmod +x "$DEST"
echo "Staged FFmpeg sidecar from $SRC -> $DEST"
"$DEST" -version | head -n 1 || true
