const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const IS_WINDOWS = process.platform === "win32";
const IS_MAC = process.platform === "darwin";

class CompressionError extends Error {
  constructor(message) {
    super(message);
    this.name = "CompressionError";
  }
}

const toolCache = new Map();
let encoderCache = null;

const ALLOWED_ENCODERS = new Set([
  "auto",
  "libx264",
  "h264_nvenc",
  "h264_qsv",
  "h264_amf",
  "h264_videotoolbox",
]);

function isFile(filePath) {
  try {
    return !!filePath && fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function fixAsarUnpacked(filePath) {
  if (!filePath || typeof filePath !== "string") return filePath;
  // Binaries inside app.asar cannot be executed. electron-builder unpacks them
  // to app.asar.unpacked, but the path returned by the package still points
  // inside the archive.
  if (filePath.includes("app.asar")) {
    const unpacked = filePath.replace("app.asar", "app.asar.unpacked");
    if (isFile(unpacked)) return unpacked;
  }
  return filePath;
}

function packageTool(name) {
  try {
    if (name === "ffmpeg") {
      const candidate = fixAsarUnpacked(require("ffmpeg-static"));
      if (isFile(candidate)) return candidate;
    } else {
      const pkg = require("@ffprobe-installer/ffprobe");
      const candidate = fixAsarUnpacked(pkg && pkg.path ? pkg.path : pkg);
      if (isFile(candidate)) return candidate;
    }
  } catch {
    // Packages are build-time dependencies and are not present in packaged apps.
  }
  return null;
}

function resourceToolCandidates(name) {
  const exe = IS_WINDOWS ? `${name}.exe` : name;
  const candidates = [];
  if (process.resourcesPath) {
    candidates.push(path.join(process.resourcesPath, "bin", exe));
    candidates.push(path.join(process.resourcesPath, "ffmpeg", exe));
    candidates.push(path.join(process.resourcesPath, exe));
  }
  candidates.push(path.join(__dirname, "..", "bin", exe));
  candidates.push(path.join(__dirname, "..", "ffmpeg", exe));
  return [...new Set(candidates)];
}

function pathTool(name) {
  const extensions = IS_WINDOWS
    ? (path.extname(name) ? [""] : (process.env.PATHEXT || ".EXE;.CMD;.BAT;.COM").split(";").filter(Boolean))
    : [""];
  const names = [];
  for (const ext of extensions) {
    names.push(name + ext.toLowerCase());
    if (ext) names.push(name + ext.toUpperCase());
  }

  for (const rawDir of (process.env.PATH || "").split(path.delimiter)) {
    const dir = rawDir.trim().replace(/^"(.*)"$/, "$1");
    if (!dir) continue;
    for (const candidateName of names) {
      const candidate = path.join(dir, candidateName);
      if (!isFile(candidate)) continue;
      if (!IS_WINDOWS) {
        try {
          fs.accessSync(candidate, fs.constants.X_OK);
        } catch {
          continue;
        }
      }
      return candidate;
    }
  }
  return null;
}

function findTool(name) {
  if (toolCache.has(name)) return toolCache.get(name);

  let found = null;
  const override = name === "ffmpeg" ? process.env.FFMPEG_PATH : process.env.FFPROBE_PATH;
  if (override && isFile(path.resolve(override))) {
    found = path.resolve(override);
  }
  if (!found) {
    for (const candidate of resourceToolCandidates(name)) {
      if (isFile(candidate)) {
        found = candidate;
        break;
      }
    }
  }
  if (!found) found = packageTool(name);
  if (!found) found = pathTool(name);

  toolCache.set(name, found);
  return found;
}

function getToolPaths() {
  return {
    ffmpeg: findTool("ffmpeg"),
    ffprobe: findTool("ffprobe"),
  };
}

function ffmpegAvailable() {
  return !!(findTool("ffmpeg") && findTool("ffprobe"));
}

function ffmpegMissingMessage() {
  const install =
    IS_WINDOWS
      ? "  - winget install Gyan.FFmpeg\n  - choco install ffmpeg"
      : IS_MAC
        ? "  - brew install ffmpeg"
        : "  - sudo apt install ffmpeg\n  - sudo dnf install ffmpeg";

  return (
    "FFmpeg/FFprobe were not found.\n\n" +
    "The app normally ships with bundled copies. If they are missing, reinstall the app, " +
    "or install FFmpeg system-wide:\n\n" +
    `${install}\n` +
    "  - https://ffmpeg.org/download.html"
  );
}

function runCapture(cmd, args, { timeoutMs = 30000, maxOutput = 8 * 1024 * 1024 } = {}) {
  return new Promise((resolve, reject) => {
    let proc;
    try {
      proc = spawn(cmd, args, { windowsHide: true });
    } catch (err) {
      reject(err);
      return;
    }

    let stdout = "";
    let stderr = "";
    let settled = false;
    let timer = null;

    const append = (current, chunk) => {
      const next = current + chunk;
      return next.length > maxOutput ? next.slice(-maxOutput) : next;
    };

    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      fn(value);
    };

    proc.stdout.setEncoding("utf8");
    proc.stderr.setEncoding("utf8");
    proc.stdout.on("data", (chunk) => { stdout = append(stdout, chunk); });
    proc.stderr.on("data", (chunk) => { stderr = append(stderr, chunk); });

    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        try { proc.kill("SIGKILL"); } catch { /* already gone */ }
        finish(reject, new CompressionError("The media tool timed out."));
      }, timeoutMs);
    }

    proc.on("error", (err) => finish(reject, err));
    proc.on("close", (code) => finish(resolve, { code, stdout, stderr }));
  });
}

async function probeVideo(filePath) {
  if (typeof filePath !== "string" || !filePath.trim()) {
    throw new CompressionError("No video file was selected.");
  }
  if (!isFile(filePath)) {
    throw new CompressionError(`File not found: ${filePath}`);
  }

  const ffprobe = findTool("ffprobe");
  if (!ffprobe) throw new CompressionError(ffmpegMissingMessage());

  const args = [
    "-v", "error",
    "-show_entries", "format=duration,size,bit_rate:stream=codec_type,bit_rate,duration",
    "-of", "json",
    filePath,
  ];

  let result;
  try {
    result = await runCapture(ffprobe, args, { timeoutMs: 30000 });
  } catch (err) {
    throw new CompressionError(`Failed to run ffprobe: ${err.message}`);
  }

  if (result.code !== 0) {
    const detail = (result.stderr || result.stdout || "").trim();
    throw new CompressionError(`Could not read video info.\n\n${detail || "ffprobe failed."}`);
  }

  let data;
  try {
    data = JSON.parse(result.stdout || "{}");
  } catch {
    throw new CompressionError("ffprobe returned invalid data.");
  }

  const fmt = data.format || {};
  const streams = Array.isArray(data.streams) ? data.streams : [];

  const hasVideo = streams.some((stream) => stream.codec_type === "video");
  if (!hasVideo) {
    throw new CompressionError("This file does not contain a video stream.");
  }

  let duration = parseFloat(fmt.duration);
  if (!Number.isFinite(duration) || duration <= 0) {
    duration = 0;
    for (const stream of streams) {
      const streamDuration = parseFloat(stream.duration);
      if (Number.isFinite(streamDuration) && streamDuration > duration) duration = streamDuration;
    }
  }
  if (!Number.isFinite(duration) || duration <= 0) {
    throw new CompressionError("Could not determine video duration.");
  }

  let sizeBytes = parseInt(fmt.size, 10);
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) {
    try { sizeBytes = fs.statSync(filePath).size; } catch { sizeBytes = 0; }
  }

  let audioBitrate = null;
  let hasAudio = false;
  for (const stream of streams) {
    if (stream.codec_type !== "audio") continue;
    hasAudio = true;
    const br = parseInt(stream.bit_rate, 10);
    if (Number.isFinite(br) && br > 0) audioBitrate = br;
    break;
  }

  if (hasAudio && !audioBitrate) {
    const fmtBr = parseInt(fmt.bit_rate, 10);
    const fmtBrInt = Number.isFinite(fmtBr) && fmtBr > 0 ? fmtBr : 0;
    audioBitrate = fmtBrInt <= 0 ? 128000 : Math.min(192000, Math.max(96000, Math.floor(fmtBrInt / 8)));
  }

  return {
    path: filePath,
    sizeBytes,
    durationSeconds: duration,
    audioBitrateBps: audioBitrate,
    hasAudio,
  };
}

function formatBytes(numBytes) {
  if (!Number.isFinite(numBytes) || numBytes < 0) return "—";
  const mb = numBytes / (1024 * 1024);
  if (mb >= 1024) return `${(mb / 1024).toFixed(2)} GB`;
  return `${mb.toFixed(1)} MB`;
}

function computeBitrates(targetSizeBytes, info) {
  if (!Number.isFinite(targetSizeBytes) || targetSizeBytes <= 0) {
    throw new CompressionError("Target size must be greater than 0.");
  }
  if (!info || !Number.isFinite(info.durationSeconds) || info.durationSeconds <= 0) {
    throw new CompressionError("Could not determine video duration.");
  }

  let totalBps = Math.floor((targetSizeBytes * 8) / info.durationSeconds);
  totalBps = Math.floor(totalBps * 0.97); // container overhead margin

  let audioBps = 0;
  if (info.hasAudio) {
    audioBps = Math.min(info.audioBitrateBps || 128000, 192000);
    audioBps = Math.max(64000, audioBps);
    if (totalBps < audioBps + 100000) {
      audioBps = Math.max(48000, Math.min(audioBps, Math.floor(totalBps / 4)));
    }
  }

  const videoBps = totalBps - audioBps;
  const minVideoBps = 100000;
  if (videoBps < minVideoBps) {
    throw new CompressionError(
      "Target size is too small for this video's duration.\n" +
      `Duration: ${info.durationSeconds.toFixed(1)}s, target: ${formatBytes(targetSizeBytes)}.\n` +
      "Choose a larger target size."
    );
  }

  return { videoBps, audioBps };
}

function parseOutTimeSeconds(line) {
  if (line.startsWith("out_time=")) {
    const match = /^out_time=(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(line);
    if (match) {
      return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
    }
  }

  // FFmpeg reports both out_time_us and out_time_ms in microseconds despite
  // the historical "ms" suffix. out_time is preferred, but keep this fallback.
  if (line.startsWith("out_time_us=") || line.startsWith("out_time_ms=")) {
    const value = Number(line.slice(line.indexOf("=") + 1).trim());
    if (Number.isFinite(value)) return value / 1_000_000;
  }

  return null;
}

function runFfmpegWithProgress(cmd, args, { phase, offset, scale, durationSeconds, onProgress, shouldCancel }) {
  return new Promise((resolve, reject) => {
    if (shouldCancel && shouldCancel()) {
      reject(new CompressionError("Compression cancelled."));
      return;
    }

    let proc;
    try {
      proc = spawn(cmd, args, { windowsHide: true });
    } catch (err) {
      reject(new CompressionError(`Failed to start ffmpeg: ${err.message}`));
      return;
    }

    let stderr = "";
    let pending = "";
    let settled = false;
    let cancelPoll = null;

    const emit = (percent, message) => {
      if (!onProgress) return;
      try { onProgress(percent, message); } catch { /* UI went away */ }
    };

    const cleanup = () => {
      if (cancelPoll) clearInterval(cancelPoll);
      cancelPoll = null;
    };

    const fail = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const ok = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    };

    const handleLine = (rawLine) => {
      const line = rawLine.trim();
      if (!line) return;

      const seconds = parseOutTimeSeconds(line);
      if (seconds !== null) {
        const pct = Math.max(0, Math.min(100, (seconds / durationSeconds) * 100));
        emit(offset + pct * scale, `${phase}: ${Math.round(pct)}%`);
      } else if (line === "progress=end") {
        emit(offset + 100 * scale, `${phase}: finalizing...`);
      }
    };

    proc.stdout.setEncoding("utf8");
    proc.stdout.on("data", (data) => {
      pending += data;
      const lines = pending.split(/\r?\n/);
      pending = lines.pop() || "";
      if (pending.length > 64 * 1024) pending = pending.slice(-64 * 1024);
      for (const line of lines) handleLine(line);
    });

    proc.stderr.setEncoding("utf8");
    proc.stderr.on("data", (data) => {
      stderr = (stderr + data).slice(-64 * 1024);
    });

    proc.on("error", (err) => {
      fail(new CompressionError(`Failed to start ffmpeg: ${err.message}`));
    });

    cancelPoll = setInterval(() => {
      if (shouldCancel && shouldCancel()) {
        try { proc.kill("SIGKILL"); } catch { /* already gone */ }
        fail(new CompressionError("Compression cancelled."));
      }
    }, 200);

    proc.on("close", (code) => {
      if (settled) return;
      if (code !== 0) {
        const detail = stderr.trim() || "ffmpeg failed.";
        fail(new CompressionError(`${phase} failed.\n\n${detail}`));
      } else {
        ok();
      }
    });
  });
}

const GPU_CANDIDATES = {
  win32: [
    { id: "h264_nvenc", label: "GPU (NVIDIA NVENC)", type: "gpu", description: "Fast, NVIDIA GPU" },
    { id: "h264_amf", label: "GPU (AMD AMF)", type: "gpu", description: "Fast, AMD GPU" },
    { id: "h264_qsv", label: "GPU (Intel Quick Sync)", type: "gpu", description: "Fast, Intel GPU" },
  ],
  darwin: [
    { id: "h264_videotoolbox", label: "GPU (Apple VideoToolbox)", type: "gpu", description: "Fast, Apple hardware" },
  ],
  linux: [
    { id: "h264_nvenc", label: "GPU (NVIDIA NVENC)", type: "gpu", description: "Fast, NVIDIA GPU" },
    { id: "h264_qsv", label: "GPU (Intel Quick Sync)", type: "gpu", description: "Fast, Intel GPU" },
  ],
};

async function canInitializeEncoder(ffmpeg, encoderId) {
  try {
    const result = await runCapture(
      ffmpeg,
      [
        "-hide_banner", "-loglevel", "error",
        "-f", "lavfi", "-i", "color=c=black:s=256x144:r=30",
        "-frames:v", "2", "-an", "-c:v", encoderId,
        "-f", "null", "-",
      ],
      { timeoutMs: 8000, maxOutput: 256 * 1024 }
    );
    return result.code === 0;
  } catch {
    return false;
  }
}

async function detectEncodersImpl() {
  const ffmpeg = findTool("ffmpeg");
  const cpu = [
    { id: "libx264", label: "CPU (H.264 / libx264)", type: "cpu", description: "Best size accuracy, slower" },
  ];
  const automaticCpu = {
    id: "auto",
    label: "Recommended (Automatic) — CPU",
    type: "auto",
    description: "Uses available hardware acceleration, then CPU",
    recommendedId: "libx264",
  };
  if (!ffmpeg) return [automaticCpu, ...cpu];

  let output = "";
  try {
    const result = await runCapture(
      ffmpeg,
      ["-hide_banner", "-encoders"],
      { timeoutMs: 12000, maxOutput: 4 * 1024 * 1024 }
    );
    output = `${result.stdout || ""}\n${result.stderr || ""}`;
  } catch {
    return [automaticCpu, ...cpu];
  }

  const available = new Set();
  for (const line of output.split(/\r?\n/)) {
    const match = /^\s*[VAS][\w.]*\s+(\S+)/.exec(line);
    if (match) available.add(match[1]);
  }

  const gpu = [];
  for (const candidate of GPU_CANDIDATES[process.platform] || []) {
    if (!available.has(candidate.id)) continue;
    if (await canInitializeEncoder(ffmpeg, candidate.id)) gpu.push(candidate);
  }

  const recommended = gpu[0] ? gpu[0].id : "libx264";
  return [
    {
      id: "auto",
      label: `Recommended (Automatic) — ${recommended === "libx264" ? "CPU" : gpu.find((item) => item.id === recommended)?.label.replace(/^GPU \((.+)\)$/, "$1") || recommended}`,
      type: "auto",
      description: "Uses NVIDIA, AMD, Intel Quick Sync, then CPU in priority order",
      recommendedId: recommended,
    },
    ...gpu,
    ...cpu,
  ];
}

function detectEncoders() {
  if (!encoderCache) {
    encoderCache = detectEncodersImpl().catch(() => [
      {
        id: "auto",
        label: "Recommended (Automatic) — CPU",
        type: "auto",
        description: "Uses available hardware acceleration, then CPU",
        recommendedId: "libx264",
      },
      { id: "libx264", label: "CPU (H.264 / libx264)", type: "cpu", description: "Best size accuracy, slower" },
    ]);
  }
  return encoderCache;
}

function getEncoderArgs(encoderId, videoBps) {
  const maxrate = String(Math.floor(videoBps * 1.5));
  const bufsize = String(Math.floor(videoBps * 2));
  const b = String(videoBps);
  const common = ["-b:v", b, "-maxrate", maxrate, "-bufsize", bufsize];
  const pixelFormat = ["-pix_fmt", "yuv420p"];

  switch (encoderId) {
    case "h264_nvenc":
      return ["-c:v", "h264_nvenc", "-preset", "p4", "-rc", "vbr", ...common, ...pixelFormat];
    case "h264_qsv":
      return ["-c:v", "h264_qsv", "-preset", "medium", ...common, ...pixelFormat];
    case "h264_amf":
      return ["-c:v", "h264_amf", "-rc", "vbr_latency", ...common, ...pixelFormat];
    case "h264_videotoolbox":
      return ["-c:v", "h264_videotoolbox", "-allow_sw", "1", ...common, ...pixelFormat];
    case "libx264":
      return ["-c:v", "libx264", "-preset", "medium", ...common, ...pixelFormat];
    default:
      throw new CompressionError("That encoding option is not supported.");
  }
}

function samePath(a, b) {
  const left = path.resolve(a);
  const right = path.resolve(b);
  return IS_WINDOWS ? left.toLowerCase() === right.toLowerCase() : left === right;
}

const IMAGE_ENCODERS = new Set(["png", "jpeg", "webp", "avif", "gif"]);
const IMAGE_INPUT_EXTENSIONS = new Set(["png", "jpg", "jpeg", "webp", "avif", "gif", "bmp"]);
const IMAGE_OUTPUT_EXTENSIONS = new Set(["png", "jpg", "jpeg", "webp", "avif", "gif"]);

function isImageFile(filePath) {
  if (typeof filePath !== "string") return false;
  const ext = path.extname(filePath).replace(".", "").toLowerCase();
  return IMAGE_INPUT_EXTENSIONS.has(ext);
}

function imageEncoders() {
  return [
    { id: "jpeg", label: "JPEG (high quality)", type: "lossy", description: "Small photo export with high quality", encoder: "mjpeg", ext: "jpg" },
    { id: "webp", label: "WebP (lossy)", type: "lossy", description: "Modern web compression with smaller sizes", encoder: "libwebp", ext: "webp" },
    { id: "avif", label: "AVIF (AV1)", type: "lossy", description: "Next-gen AV1 compression, smallest files", encoder: "libaom-av1", ext: "avif" },
    { id: "png", label: "PNG (lossless)", type: "lossless", description: "Lossless recompression for graphics and screenshots", encoder: "png", ext: "png" },
    { id: "gif", label: "GIF (palette)", type: "lossy", description: "GIF with an optimized color palette", encoder: "gif", ext: "gif" },
  ];
}

function getImageEncoderArgs(encoderId, quality, _info) {
  if (encoderId === "png") {
    return ["-c:v", "png", "-compression_level", "9", "-f", "image2", "-update", "1"];
  }
  const q = Number.isFinite(quality) && quality > 0 ? Math.round(quality) : 5;
  if (encoderId === "jpeg") {
    const clamped = Math.max(2, Math.min(31, q));
    return ["-c:v", "mjpeg", "-qscale:v", String(clamped), "-f", "image2", "-update", "1"];
  }
  if (encoderId === "webp") {
    const clamped = Math.max(1, Math.min(100, q));
    return ["-c:v", "libwebp", "-quality", String(clamped), "-f", "webp"];
  }
  if (encoderId === "avif") {
    const crf = Math.max(10, Math.min(63, q));
    return [
      "-c:v", "libaom-av1",
      "-still-picture", "1",
      "-crf", String(crf),
      "-b:v", "0",
      "-cpu-used", "6",
      "-pix_fmt", "yuv420p",
      "-f", "avif",
    ];
  }
  if (encoderId === "gif") {
    const colors = Math.max(16, Math.min(256, q));
    return [
      "-vf", `split[s0][s1];[s0]palettegen=max_colors=${colors}[p];[s1][p]paletteuse`,
      "-f", "gif",
    ];
  }
  throw new CompressionError("That image output format is not supported.");
}

async function probeImage(filePath) {
  if (typeof filePath !== "string" || !filePath.trim()) {
    throw new CompressionError("No image file was selected.");
  }
  if (!isImageFile(filePath)) {
    throw new CompressionError(`Unsupported image format: ${path.extname(filePath) || filePath}`);
  }
  if (!isFile(filePath)) {
    throw new CompressionError(`File not found: ${filePath}`);
  }

  const ffprobe = findTool("ffprobe");
  if (!ffprobe) throw new CompressionError(ffmpegMissingMessage());

  const result = await runCapture(
    ffprobe,
    [
      "-v", "error",
      "-show_entries", "stream=codec_type,width,height",
      "-show_entries", "format=format_name,duration",
      "-of", "json",
      filePath,
    ],
    { timeoutMs: 30000 }
  );

  if (result.code !== 0) {
    const detail = (result.stderr || result.stdout || "").trim();
    throw new CompressionError(`Could not read image info.\n\n${detail || "ffprobe failed."}`);
  }

  let data;
  try {
    data = JSON.parse(result.stdout || "{}");
  } catch {
    throw new CompressionError("ffprobe returned invalid data.");
  }

  const streams = Array.isArray(data.streams) ? data.streams : [];
  const video = streams.find((stream) => stream.codec_type === "video") || streams[0];
  const fmt = data.format || {};

  let duration = parseFloat(fmt.duration);
  if (!Number.isFinite(duration) || duration <= 0) duration = 1;

  let sizeBytes = parseInt(fmt.size, 10);
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) {
    try { sizeBytes = fs.statSync(filePath).size; } catch { sizeBytes = 0; }
  }

  return {
    path: filePath,
    sizeBytes,
    durationSeconds: duration,
    width: parseInt(video?.width, 10) || 0,
    height: parseInt(video?.height, 10) || 0,
    format: fmt.format_name || "unknown",
    hasAudio: false,
  };
}

async function compressVideo({
  inputPath,
  outputPath,
  targetSizeBytes,
  encoder,
  onProgress,
  shouldCancel,
  _autoFallbackChain = null,
}) {
  if (typeof inputPath !== "string" || typeof outputPath !== "string" || !inputPath || !outputPath) {
    throw new CompressionError("Input and output paths are required.");
  }

  const ffmpeg = findTool("ffmpeg");
  if (!ffmpeg) throw new CompressionError(ffmpegMissingMessage());

  const requestedAuto = !encoder || encoder === "auto";
  let encoderId = typeof encoder === "string" && encoder ? encoder : "auto";
  if (!ALLOWED_ENCODERS.has(encoderId)) {
    throw new CompressionError("That encoding option is not supported.");
  }
  if (encoderId === "auto") {
    const detected = await detectEncoders();
    const detectedHardware = detected.filter((item) => item.type === "gpu").map((item) => item.id);
    const detectedChain = [...detectedHardware, "libx264"];
    const chain = Array.isArray(_autoFallbackChain) && _autoFallbackChain.length
      ? _autoFallbackChain
      : detectedChain;
    encoderId = chain[0] || "libx264";
  }
  const info = await probeVideo(inputPath);

  if (!Number.isFinite(targetSizeBytes) || targetSizeBytes <= 0) {
    throw new CompressionError("Target size must be greater than 0.");
  }
  if (targetSizeBytes >= info.sizeBytes) {
    throw new CompressionError("Target size must be smaller than the source file.");
  }

  const absIn = path.resolve(inputPath);
  let absOut = path.resolve(outputPath);
  if (samePath(absIn, absOut)) {
    throw new CompressionError("Output path must be different from input path.");
  }

  let outExt = path.extname(absOut).toLowerCase();
  if (!outExt) {
    absOut += ".mp4";
    outExt = ".mp4";
  }
  if (outExt !== ".mp4" && outExt !== ".mkv") {
    throw new CompressionError("Output file must use the .mp4 or .mkv extension.");
  }
  if (fs.existsSync(absOut) && !isFile(absOut)) {
    throw new CompressionError("The output path is not a file.");
  }

  fs.mkdirSync(path.dirname(absOut), { recursive: true });

  const outputBase = path.basename(absOut, path.extname(absOut));
  const tempOut = path.join(
    path.dirname(absOut),
    `.${outputBase}.compresssir-${process.pid}-${Date.now()}${outExt}`
  );

  const { videoBps, audioBps } = computeBitrates(targetSizeBytes, info);
  const report = (pct, msg) => {
    if (!onProgress) return;
    try { onProgress(Math.max(0, Math.min(100, pct)), msg); } catch { /* UI went away */ }
  };
  const cancelled = () => !!(shouldCancel && shouldCancel());

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "compresssir-"));
  const passlog = path.join(tempDir, "pass");
  const videoArgs = getEncoderArgs(encoderId, videoBps);
  const audioArgs = info.hasAudio ? ["-c:a", "aac", "-b:a", String(audioBps)] : ["-an"];
  const containerArgs = outExt === ".mp4" ? ["-movflags", "+faststart"] : [];
  const formatArgs = outExt === ".mp4" ? ["-f", "mp4"] : ["-f", "matroska"];
  const inputArgs = [
    "-y", "-hide_banner", "-loglevel", "error",
    "-i", absIn,
    "-map", "0:v:0",
    "-sn", "-dn",
  ];

  try {
    if (encoderId === "libx264") {
      const pass1Args = [
        ...inputArgs,
        ...videoArgs,
        "-an",
        "-pass", "1",
        "-passlogfile", passlog,
        "-progress", "pipe:1", "-nostats",
        "-f", "null",
        IS_WINDOWS ? "NUL" : "/dev/null",
      ];
      const pass2Args = [
        ...inputArgs,
        "-map", "0:a:0?",
        ...videoArgs,
        ...audioArgs,
        "-pass", "2",
        "-passlogfile", passlog,
        ...containerArgs,
        ...formatArgs,
        "-progress", "pipe:1", "-nostats",
        tempOut,
      ];

      report(0, "Pass 1/2: analyzing video...");
      await runFfmpegWithProgress(ffmpeg, pass1Args, {
        phase: "Pass 1/2", offset: 0, scale: 0.45,
        durationSeconds: info.durationSeconds, onProgress: report, shouldCancel: cancelled,
      });
      report(45, "Pass 2/2: compressing...");
      await runFfmpegWithProgress(ffmpeg, pass2Args, {
        phase: "Pass 2/2", offset: 45, scale: 0.55,
        durationSeconds: info.durationSeconds, onProgress: report, shouldCancel: cancelled,
      });
    } else {
      const args = [
        ...inputArgs,
        "-map", "0:a:0?",
        ...videoArgs,
        ...audioArgs,
        ...containerArgs,
        ...formatArgs,
        "-progress", "pipe:1", "-nostats",
        tempOut,
      ];
      report(0, "Compressing with hardware encoder...");
      await runFfmpegWithProgress(ffmpeg, args, {
        phase: "Encoding", offset: 0, scale: 1,
        durationSeconds: info.durationSeconds, onProgress: report, shouldCancel: cancelled,
      });
    }

    if (cancelled()) throw new CompressionError("Compression cancelled.");
    if (!isFile(tempOut)) {
      throw new CompressionError("Compression finished but the output file was not created.");
    }
    const tempSize = fs.statSync(tempOut).size;
    if (tempSize <= 0) {
      throw new CompressionError("Compression produced an empty output file.");
    }

    try {
      fs.rmSync(absOut, { force: true });
      fs.renameSync(tempOut, absOut);
    } catch (err) {
      throw new CompressionError(`Could not save the output file: ${err.message}`);
    }

    const finalSize = fs.statSync(absOut).size;
    report(100, "Done");
    return { outputPath: absOut, finalSizeBytes: finalSize };
  } catch (error) {
    const canFallback = requestedAuto
      && !cancelled()
      && encoderId !== "libx264"
      && (!Array.isArray(_autoFallbackChain) || _autoFallbackChain.length > 1);

    if (canFallback) {
      const remaining = Array.isArray(_autoFallbackChain) && _autoFallbackChain.length
        ? _autoFallbackChain.slice(1)
        : (await detectEncoders())
            .filter((item) => item.type === "gpu")
            .map((item) => item.id)
            .concat("libx264")
            .slice(1);
      if (remaining.length) {
        try { fs.rmSync(tempOut, { force: true }); } catch { /* best effort */ }
        report(0, "Hardware encoder unavailable; trying the next option...");
        return compressVideo({
          inputPath,
          outputPath,
          targetSizeBytes,
          encoder: "auto",
          onProgress,
          shouldCancel,
          _autoFallbackChain: remaining,
        });
      }
    }
    throw error;
  } finally {
    try { fs.rmSync(tempOut, { force: true }); } catch { /* already renamed */ }
    try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch { /* best effort */ }
  }
}

async function compressImage({ inputPath, outputPath, targetSizeBytes, encoder, onProgress, shouldCancel }) {
  if (typeof inputPath !== "string" || typeof outputPath !== "string" || !inputPath || !outputPath) {
    throw new CompressionError("Input and output paths are required.");
  }
  if (!isImageFile(inputPath)) throw new CompressionError("The source file is not an image.");
  if (!isFile(inputPath)) throw new CompressionError(`File not found: ${inputPath}`);

  const absIn = path.resolve(inputPath);
  const absOut = path.resolve(outputPath);
  if (samePath(absIn, absOut)) throw new CompressionError("Output path must be different from input path.");
  const outExt = path.extname(absOut).replace(".", "").toLowerCase();
  if (!IMAGE_OUTPUT_EXTENSIONS.has(outExt)) throw new CompressionError("Output file must use a supported image extension.");

  const info = await probeImage(absIn);
  if (!Number.isFinite(targetSizeBytes) || targetSizeBytes <= 0) {
    throw new CompressionError("Target size must be greater than 0.");
  }
  if (targetSizeBytes >= info.sizeBytes) {
    throw new CompressionError("Target size must be smaller than the source file.");
  }

  const encoderId = typeof encoder === "string" && encoder ? encoder : "jpeg";
  if (!IMAGE_ENCODERS.has(encoderId)) {
    throw new CompressionError("That image output format is not supported.");
  }
  const duration = info && Number.isFinite(info.durationSeconds) && info.durationSeconds > 0 ? info.durationSeconds : 1;
  const ffmpeg = findTool("ffmpeg");
  if (!ffmpeg) throw new CompressionError(ffmpegMissingMessage());

  fs.mkdirSync(path.dirname(absOut), { recursive: true });
  const outputBase = path.basename(absOut, path.extname(absOut));
  const tempOut = path.join(
    path.dirname(absOut),
    `.${outputBase}.compresssir-${process.pid}-${Date.now()}${path.extname(absOut)}`
  );
  const cancelled = () => !!(shouldCancel && shouldCancel());
  const report = (pct, msg) => {
    if (!onProgress) return;
    try { onProgress(Math.max(0, Math.min(100, pct)), msg); } catch { /* UI went away */ }
  };

  const runAttempt = async (quality, attemptIndex, totalAttempts) => {
    if (cancelled()) throw new CompressionError("Compression cancelled.");
    const args = ["-y", "-hide_banner", "-loglevel", "error", "-i", absIn, "-map", "0:v:0"];
    if (encoderId !== "png" && encoderId !== "gif") args.push("-an");
    args.push(...getImageEncoderArgs(encoderId, quality, info));
    args.push("-progress", "pipe:1", "-nostats", tempOut);

    const span = 100 / totalAttempts;
    const offset = (attemptIndex - 1) * span;
    const phase = totalAttempts > 1 ? `Optimizing (${attemptIndex}/${totalAttempts})` : "Compressing image";
    report(offset, `${phase}...`);
    await runFfmpegWithProgress(ffmpeg, args, {
      phase,
      offset,
      scale: span / 100,
      durationSeconds: duration,
      onProgress: report,
      shouldCancel: cancelled,
    });
    if (cancelled()) throw new CompressionError("Compression cancelled.");
    if (!isFile(tempOut)) {
      throw new CompressionError("Compression finished but the output file was not created.");
    }
    const size = fs.statSync(tempOut).size;
    if (size <= 0) {
      throw new CompressionError("Compression produced an empty output file.");
    }
    return size;
  };

  try {
    let bestBytes = null;

    if (encoderId === "png") {
      const size = await runAttempt(1, 1, 1);
      if (size <= targetSizeBytes) {
        bestBytes = fs.readFileSync(tempOut);
      } else {
        throw new CompressionError(
          `Lossless PNG produced ${formatBytes(size)}, which is larger than the ${formatBytes(targetSizeBytes)} target.\n` +
          "Choose a larger target size or switch output format to WebP, AVIF, or JPEG."
        );
      }
    } else if (encoderId === "gif") {
      const paletteSteps = [256, 128, 64, 32, 16];
      for (let i = 0; i < paletteSteps.length; i += 1) {
        const size = await runAttempt(paletteSteps[i], i + 1, paletteSteps.length);
        if (size <= targetSizeBytes) {
          bestBytes = fs.readFileSync(tempOut);
          break;
        }
      }
      if (!bestBytes) {
        throw new CompressionError(
          `Could not fit the image under ${formatBytes(targetSizeBytes)} with GIF.\n` +
          "Choose a larger target size or switch output format to WebP or AVIF."
        );
      }
    } else {
      // Binary search for the highest visual quality whose encoded size <= targetSizeBytes.
      // jpeg: q in [2..31] (lower = better quality, larger file)
      // webp: quality in [1..100] (higher = better quality, larger file)
      // avif: crf in [10..63] (lower = better quality, larger file)
      const isHigherBetter = encoderId === "webp";
      let low = encoderId === "jpeg" ? 2 : encoderId === "avif" ? 10 : 1;
      let high = encoderId === "jpeg" ? 31 : encoderId === "avif" ? 63 : 100;
      const maxAttempts = encoderId === "avif" ? 6 : 7;

      for (let attempt = 1; attempt <= maxAttempts && low <= high; attempt += 1) {
        const mid = Math.floor((low + high) / 2);
        const size = await runAttempt(mid, attempt, maxAttempts);
        if (size <= targetSizeBytes) {
          bestBytes = fs.readFileSync(tempOut);
          // Try for higher quality
          if (isHigherBetter) low = mid + 1;
          else high = mid - 1;
        } else {
          // Need stronger compression
          if (isHigherBetter) high = mid - 1;
          else low = mid + 1;
        }
      }

      if (!bestBytes) {
        throw new CompressionError(
          `Could not fit the image under ${formatBytes(targetSizeBytes)} with ${encoderId.toUpperCase()}.\n` +
          "Choose a larger target size."
        );
      }
    }

    try {
      fs.writeFileSync(tempOut, bestBytes);
      fs.rmSync(absOut, { force: true });
      fs.renameSync(tempOut, absOut);
    } catch (err) {
      throw new CompressionError(`Could not save the output file: ${err.message}`);
    }

    const finalSize = fs.statSync(absOut).size;
    report(100, "Done");
    return { outputPath: absOut, finalSizeBytes: finalSize };
  } finally {
    try { fs.rmSync(tempOut, { force: true }); } catch { /* already renamed or absent */ }
  }
}

module.exports = {
  CompressionError,
  ffmpegAvailable,
  ffmpegMissingMessage,
  getToolPaths,
  probeVideo,
  formatBytes,
  computeBitrates,
  parseOutTimeSeconds,
  getEncoderArgs,
  detectEncoders,
  compressVideo,
  imageEncoders,
  isImageFile,
  probeImage,
  getImageEncoderArgs,
  compressImage,
};
