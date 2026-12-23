# Cinetyr

**Cinetyr** (`dev.cinetyr.studio`) is the lightweight non-linear cinematic & video compositor for **KeoH Game Suite**.

Designed to assemble PNG image sequences rendered by **Celari**, compose multi-layer scenes with transparency, blend modes, primary color grading, audio tracks, and `.srt` subtitles, and export deterministic final videos for **Divyr** games using a packaged **FFmpeg sidecar**.

## Stack

- **Frontend:** Angular 22 (Zoneless, Signals) + WebGL2 + Web Audio API + `pnpm`
- **Desktop shell:** Tauri v2 (Rust) + custom `cinetyr-media://` binary protocol (no Base64 JSON IPC) + packaged FFmpeg sidecar (`externalBin`)
- **Shared Rust core:** `crates/cinetyr-core` (PNG header scanner, Celari `manifest_export.json` bundle loader, `symphonia` waveform extractor, `.srt` parser/writer, thumbnailer, deterministic FFmpeg `filter_complex` planner & progress parser)
- **Automation:** `crates/cinetyr-cli` (headless CLI + stdio JSON-RPC 2.0 MCP server)
- **i18n:** English (default) and Spanish (`Settings -> Language`)

## Quick Start

```bash
# Stage host FFmpeg sidecar, generate icons, and install dependencies
make sidecar
make icons
make install

# Install Linux/Wayland desktop entry & hicolor icons
make install-desktop

# Run desktop studio (Angular on :1470 + Tauri)
make dev

# Or run frontend only in browser demo mode
make web
```

## Headless CLI & MCP Server

```bash
# Build release CLI
make cli

# Scan a folder or Celari export bundle
./target/release/cinetyr-cli scan /path/to/celari_export

# Create a project and import a Celari scene (PNG sequence + master WAV)
./target/release/cinetyr-cli new --name "Intro" --fps 24 --width 1920 --height 1080 intro.cinetyr.json
./target/release/cinetyr-cli import-celari --project intro.cinetyr.json /path/to/celari_export

# Render video with FFmpeg
./target/release/cinetyr-cli render --project intro.cinetyr.json --output intro.mp4 --preset web-h264

# Start stdio MCP server
make mcp
```

## Verification

```bash
make check       # cargo check --workspace
make test-rust   # Rust unit & integration tests (incl. real FFmpeg MP4/WebM renders)
make test-web    # Angular Vitest suite with coverage
make build       # Production Angular build
```

## FFmpeg Sidecar & Licensing

See [`docs/ffmpeg-licensing.md`](./docs/ffmpeg-licensing.md) for details on packaging and LGPL vs GPL considerations.
