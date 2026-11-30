# Third-party notices

CompressSir is licensed under the MIT License (see `LICENSE`).

The packaged application includes the following third-party components. Full
license texts are shipped alongside the binaries inside the installed
application and are also available from the upstream projects.

## Electron

- License: MIT
- Project: https://github.com/electron/electron
- Copyright: Electron contributors

Electron bundles Chromium, Node.js, and other components with their own
licenses. The Electron distribution includes `LICENSES.chromium.html` in the
application resources.

## FFmpeg and FFprobe

- FFmpeg binary: provided by `ffmpeg-static` (https://github.com/eugeneware/ffmpeg-static)
- FFmpeg license: GPL-3.0-or-later (as built and distributed by `ffmpeg-static`)
- FFprobe binary: provided by `@ffprobe-installer/ffprobe` (https://github.com/kribblo/node-ffprobe-installer)
- FFprobe license: LGPL-2.1
- FFmpeg project: https://ffmpeg.org

FFmpeg and FFprobe are separate executable programs invoked by CompressSir.
The corresponding source code is available from the upstream projects and from
the binary distributors listed above. The GPL and LGPL license texts are
included with the binaries in the packaged application.

## ffmpeg-static

- License: GPL-3.0-or-later
- Project: https://github.com/eugeneware/ffmpeg-static

## @ffprobe-installer/ffprobe

- License: LGPL-2.1
- Project: https://github.com/kribblo/node-ffprobe-installer

## Application dependencies

Other production dependencies are listed in `package-lock.json` and retain
their respective licenses. Run `npm ls --omit=dev` to list them for a given
installation.
