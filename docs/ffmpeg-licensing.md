# FFmpeg Sidecar Packaging & Licensing

Cinetyr uses Tauri v2's `externalBin` mechanism to bundle an `ffmpeg` sidecar binary at:

```text
src-tauri/binaries/ffmpeg-<target-triple>[.exe]
```

For example, on Linux x86_64:

```text
src-tauri/binaries/ffmpeg-x86_64-unknown-linux-gnu
```

## Local Development

Run `make sidecar` (or `./scripts/setup-ffmpeg-sidecar.sh`). By default it stages the system `ffmpeg` binary (or the path in `$FFMPEG_BIN`) into `src-tauri/binaries/ffmpeg-<host-triple>`. The staged binary is gitignored so large executables are never committed to the repository.

## Release Packaging Considerations

FFmpeg's effective license depends on the build flags used to compile the distributed binary:

- **LGPL v2.1+ build:** Compiled without `--enable-gpl` or `--enable-nonfree` (e.g., using VP9/`libvpx`, ProRes, OpenH264, or hardware encoders). Safe to distribute alongside MIT/proprietary apps when LGPL obligations are met (linking notice, source offer for FFmpeg).
- **GPL v2+/v3+ build:** Compiled with `--enable-gpl` (required for `libx264` and `libx265`). When distributing installers that bundle a GPL FFmpeg binary as a separate sidecar process, document the FFmpeg build configuration (`ffmpeg -version`), include the GPL license text, and provide source availability information in the release notes.

## Security Policy (Tauri v2 Capabilities)

`src-tauri/capabilities/default.json` grants `shell:allow-execute` **only** to the packaged sidecar `"binaries/ffmpeg"` (`"sidecar": true`), preventing arbitrary shell command execution from the WebView.
