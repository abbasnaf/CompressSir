# CompressSir

CompressSir is a desktop video compressor for Windows, macOS, and Linux. Pick a
video, choose an exact target size in megabytes, and export a clean H.264/AAC
copy. FFmpeg and FFprobe are bundled, so end users do not need to install
anything else.

![CompressSir](renderer/assets/logo-256.png)

## Features

- MP4, MKV, MOV, AVI, WEBM, M4V, WMV, FLV, TS, MTS, MPEG, 3GP, and OGV input
- Exact target size with a slider or MB input
- Two-pass x264 encoding for accurate output sizes
- Recommended automatic hardware encoding: NVIDIA NVENC first, AMD AMF second,
  Intel Quick Sync third, then CPU libx264 (detected and initialized at runtime)
- Live progress, ETA, cancellation, and partial-file cleanup
- Bundled FFmpeg/FFprobe with a system-PATH fallback
- Responsive Redline interface with keyboard-accessible controls
- Sandboxed renderer, context isolation, strict CSP, and validated IPC
- Image compression for PNG, JPEG, WebP, AVIF, and GIF output in addition to
  video, selectable from the Video/Image mode switch

## Platform support

| Platform | Architecture | Installer formats |
| --- | --- | --- |
| Windows 10/11 | x64 | NSIS setup, portable EXE |
| macOS 12+ | Intel x64, Apple silicon arm64 | DMG, ZIP |
| Linux | x64 | AppImage, DEB |

Builds must run on the target operating system. `ffmpeg-static` and
`@ffprobe-installer/ffprobe` install the binary for the build host, and macOS
DMG creation requires macOS tools, so a Windows machine cannot produce a valid
macOS or Linux package. The included GitHub Actions workflow builds every
platform on a native runner and is the source of truth for release artifacts.

## Development requirements

- Node.js 22.12 or newer (`.nvmrc` pins 22.12.0)
- npm 10 or newer
- Platform build tools:
  - Windows: no extra tools for NSIS
  - macOS: Xcode Command Line Tools for signing/notarization
  - Linux: standard Electron/AppImage build dependencies

## Install and run

```bash
npm ci
npm start
```

`npm start` launches Electron with DevTools available. Packaged builds disable
DevTools and the developer menu.

Useful commands:

```bash
npm run verify   # syntax-check every JavaScript entry point
npm test         # unit tests for bitrate, progress and encoder logic
npm run pack     # unpacked app in dist/
npm run dist     # installer for the current platform and architecture
```

## Building installers

Run these on the matching operating system:

```bash
# Windows x64: setup and portable EXE
npm run dist:win

# macOS: DMG and ZIP for the host architecture (x64 or arm64)
npm run dist:mac

# Linux x64: AppImage and DEB
npm run dist:linux
```

Artifacts are written to `dist/`:

- `CompressSir-Setup-<version>-x64.exe`
- `CompressSir-Portable-<version>-x64.exe`
- `CompressSir-<version>-x64.dmg` / `CompressSir-<version>-arm64.dmg`
- `CompressSir-<version>-x86_64.AppImage`
- `CompressSir-<version>-amd64.deb`

To build macOS for both architectures, run the macOS job on an Intel runner and
an Apple-silicon runner, or use the CI matrix. Do not use a universal build:
the bundled FFmpeg and FFprobe binaries are architecture-specific.

### FFmpeg resolution

CompressSir looks for the media tools in this order:

1. `FFMPEG_PATH` and `FFPROBE_PATH` environment variables
2. `bin/` or `ffmpeg/` directories next to the app resources (a manual override)
3. Packaged `ffmpeg-static` and `@ffprobe-installer/ffprobe` binaries
4. The system `PATH`

If the bundled tools are missing, the app shows install guidance for the host
OS. End users should normally reinstall the app rather than install FFmpeg
manually.

## Signing and notarization

Unsigned local builds are fully functional. Production releases should be
signed so Windows SmartScreen and macOS Gatekeeper trust them.

### Windows

Provide a code-signing certificate to electron-builder:

```powershell
$env:CSC_LINK = "C:\path\to\certificate.pfx"
$env:CSC_KEY_PASSWORD = "certificate-password"
npm run dist:win
```

`CSC_LINK` can also be a base64-encoded PFX. Use an EV certificate for the best
SmartScreen reputation.

### macOS

Set a Developer ID Application certificate and Apple notary credentials:

```bash
export CSC_LINK="/path/to/developer-id.p12"
export CSC_KEY_PASSWORD="certificate-password"
export APPLE_ID="you@example.com"
export APPLE_APP_SPECIFIC_PASSWORD="xxxx-xxxx-xxxx-xxxx"
export APPLE_TEAM_ID="ABCDE12345"
npm run dist:mac
```

`scripts/notarize.js` runs after signing only when all three Apple variables
are present. It submits the `.app` to Apple's notary service. Hardened runtime
and the required entitlements are configured in `package.json` and
`build/entitlements.mac.plist`.

To explicitly skip signing on macOS:

```bash
CSC_IDENTITY_AUTO_DISCOVERY=false npm run dist:mac
```

Without a Developer ID certificate, macOS users must right-click the app and
choose **Open** the first time (or remove the quarantine attribute from a
build you trust).

## CI and releases

`.github/workflows/build.yml` builds native installers on:

- `windows-latest` (x64)
- `macos-15-intel` (x64)
- `macos-15` (arm64)
- `ubuntu-22.04` (x64)

Every push and pull request runs syntax checks, tests, and unsigned platform
builds, then uploads the installers as workflow artifacts. Only tagged releases
use the signing/notarization secrets. Push a version tag to publish a GitHub
release:

```bash
git tag v1.0.0
git push origin v1.0.0
```

The release job downloads all platform artifacts and attaches them to the
GitHub release. Add `WIN_CSC_LINK`, `WIN_CSC_KEY_PASSWORD`, `MAC_CSC_LINK`,
`MAC_CSC_KEY_PASSWORD`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, and
`APPLE_TEAM_ID` as repository secrets to produce signed and notarized release
builds.

## How compression works

1. FFprobe reads the duration, source size, and audio bitrate.
2. CompressSir reserves a small container-overhead margin and subtracts the
   audio bitrate from the target.
3. The remaining video bitrate is encoded as H.264.
4. The CPU path uses two-pass x264; hardware encoders use a single pass with a
   capped variable bitrate.
5. Output is written to a temporary file, validated, and atomically renamed.
   Cancelling or failing removes the partial file.

Very small targets for long videos are rejected rather than producing an
unusable result.

Images use a single-pass encoder with a retried quality setting until the output
fits the requested target size. Lossless PNG output keeps every pixel unchanged.

## Security notes

- Renderer runs with `sandbox: true`, `contextIsolation: true`, and
  `nodeIntegration: false`.
- The preload script exposes a small, fixed IPC surface.
- The main process validates IPC senders, paths, target sizes, output
  extensions, and encoder names.
- Navigation, new windows, webviews, and permission requests are blocked.
- The renderer loads only local assets under a strict Content Security Policy.
- A single-instance lock prevents two copies from fighting over one output.
- Errors are appended to `errors.log` in the app's user-data directory.

CompressSir does not use the network at runtime.

## Troubleshooting

**"FFmpeg missing"**

Reinstall the app first. For development, run `npm rebuild ffmpeg-static` and
`npm rebuild @ffprobe-installer/ffprobe`, or install FFmpeg through your
package manager (`winget`, `choco`, `brew`, `apt`, or `dnf`).

**macOS says the app is damaged or from an unidentified developer**

The build is unsigned. Right-click the app and choose **Open**, or verify the
download and remove quarantine:

```bash
xattr -dr com.apple.quarantine /Applications/CompressSir.app
```

**Linux AppImage does not launch**

Make it executable:

```bash
chmod +x CompressSir-1.0.0-x86_64.AppImage
./CompressSir-1.0.0-x86_64.AppImage
```

Ubuntu 24.04 and newer may restrict unprivileged user namespaces for AppImages.
Use the DEB package instead when available.

**npm install cannot download FFmpeg**

Set `HTTPS_PROXY` if you are behind a proxy, then rerun:

```bash
npm rebuild ffmpeg-static
```

## Project layout

| Path | Purpose |
| --- | --- |
| `main.js` | Electron main process, window lifecycle, IPC handlers |
| `preload.js` | Minimal, sandboxed renderer bridge |
| `src/compress.js` | FFmpeg/FFprobe discovery and compression pipeline |
| `renderer/` | HTML, CSS, JavaScript, and logo assets for the UI |
| `build/` | Icons, macOS entitlements, and install-resource files |
| `scripts/notarize.js` | Optional macOS notarization hook |
| `test/` | Node unit tests for pure compression logic |
| `.github/workflows/build.yml` | Native multi-platform builds and releases |
| `.nvmrc`, `.env.example` | Toolchain version and documented local overrides |

## License

CompressSir is MIT licensed. See `LICENSE`. Bundled FFmpeg, FFprobe, Electron,
and Chromium components retain their own licenses; see
`THIRD_PARTY_NOTICES.md` and the license files installed with the application.
