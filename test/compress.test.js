"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const {
  CompressionError,
  computeBitrates,
  compressImage,
  compressVideo,
  formatBytes,
  getEncoderArgs,
  getImageEncoderArgs,
  getToolPaths,
  imageEncoders,
  isImageFile,
  parseOutTimeSeconds,
  probeImage,
  probeVideo,
} = require("../src/compress");

test("formatBytes formats megabytes and gigabytes", () => {
  assert.equal(formatBytes(0), "0.0 MB");
  assert.equal(formatBytes(1024 * 1024), "1.0 MB");
  assert.equal(formatBytes(1536 * 1024 * 1024), "1.50 GB");
  assert.equal(formatBytes(-1), "—");
  assert.equal(formatBytes(Number.NaN), "—");
});

test("computeBitrates reserves audio bitrate and container overhead", () => {
  const result = computeBitrates(10 * 1024 * 1024, {
    durationSeconds: 60,
    hasAudio: true,
    audioBitrateBps: 128000,
  });

  assert.equal(result.audioBps, 128000);
  assert.ok(result.videoBps > 1_000_000);
  assert.ok(result.videoBps < 1_400_000);
});

test("computeBitrates caps high source audio bitrates", () => {
  const result = computeBitrates(50 * 1024 * 1024, {
    durationSeconds: 300,
    hasAudio: true,
    audioBitrateBps: 512000,
  });

  assert.equal(result.audioBps, 192000);
});

test("computeBitrates handles videos without audio", () => {
  const result = computeBitrates(20 * 1024 * 1024, {
    durationSeconds: 120,
    hasAudio: false,
    audioBitrateBps: null,
  });

  assert.equal(result.audioBps, 0);
  assert.ok(result.videoBps > 1_000_000);
});

test("computeBitrates rejects impossible target sizes", () => {
  assert.throws(
    () => computeBitrates(1024, { durationSeconds: 3600, hasAudio: false }),
    CompressionError
  );
});

test("computeBitrates rejects invalid input", () => {
  assert.throws(() => computeBitrates(0, { durationSeconds: 60 }), CompressionError);
  assert.throws(() => computeBitrates(1024, { durationSeconds: 0 }), CompressionError);
});

test("parseOutTimeSeconds understands all ffmpeg progress formats", () => {
  assert.equal(parseOutTimeSeconds("out_time=00:01:30.50"), 90.5);
  assert.equal(parseOutTimeSeconds("out_time_us=90500000"), 90.5);
  assert.equal(parseOutTimeSeconds("out_time_ms=90500000"), 90.5);
  assert.equal(parseOutTimeSeconds("progress=continue"), null);
});

test("getEncoderArgs applies bitrate caps and pixel format for every encoder", () => {
  const encoders = ["libx264", "h264_nvenc", "h264_qsv", "h264_amf", "h264_videotoolbox"];
  for (const encoder of encoders) {
    const args = getEncoderArgs(encoder, 1000000);
    assert.ok(args.includes("-c:v"));
    assert.ok(args.includes(encoder));
    assert.ok(args.includes("yuv420p"));
    assert.ok(args.includes("1000000"));
    assert.ok(args.includes("1500000"));
    assert.ok(args.includes("2000000"));
  }

  assert.throws(() => getEncoderArgs("not-an-encoder", 1000000), CompressionError);
});

test("getImageEncoderArgs builds arguments for every supported image format", () => {
  const jpeg = getImageEncoderArgs("jpeg", 10, { durationSeconds: 2 });
  assert.ok(jpeg.includes("-c:v"));
  assert.ok(jpeg.includes("mjpeg"));
  assert.ok(jpeg.includes("-qscale:v"));
  assert.ok(jpeg.includes("10"));

  const webp = getImageEncoderArgs("webp", 75, {});
  assert.ok(webp.includes("libwebp"));
  assert.ok(webp.includes("-quality"));
  assert.ok(webp.includes("75"));
  assert.ok(webp.includes("-f"));
  assert.ok(webp.includes("webp"));

  const avif = getImageEncoderArgs("avif", 32, {});
  assert.ok(avif.includes("libaom-av1"));
  assert.ok(avif.includes("-still-picture"));
  assert.ok(avif.includes("-crf"));
  assert.ok(avif.includes("32"));
  assert.ok(avif.includes("avif"));

  const gif = getImageEncoderArgs("gif", 64, {});
  assert.ok(gif.some((arg) => arg.includes("palettegen=max_colors=64")));
  assert.ok(gif.includes("gif"));

  const lossless = getImageEncoderArgs("png", 5, {});
  assert.ok(lossless.includes("-c:v"));
  assert.ok(lossless.includes("png"));
  assert.ok(!lossless.includes("-qscale:v"));

  assert.throws(() => getImageEncoderArgs("tiff", 5, {}), CompressionError);
});

test("imageEncoders exposes expected formats and encoder IDs", () => {
  const list = imageEncoders();
  const byId = new Map(list.map((item) => [item.id, item]));
  assert.equal(byId.get("jpeg").encoder, "mjpeg");
  assert.equal(byId.get("webp").encoder, "libwebp");
  assert.equal(byId.get("avif").encoder, "libaom-av1");
  assert.equal(byId.get("png").encoder, "png");
  assert.equal(byId.get("gif").encoder, "gif");
});

test("isImageFile accepts image files and rejects media files", () => {
  assert.equal(isImageFile("/tmp/photo.jpg"), true);
  assert.equal(isImageFile("/tmp/photo.png"), true);
  assert.equal(isImageFile("/tmp/photo.webp"), true);
  assert.equal(isImageFile("/tmp/photo.gif"), true);
  assert.equal(isImageFile("/tmp/photo.avif"), true);
  assert.equal(isImageFile("/tmp/video.mp4"), false);
  assert.equal(isImageFile("/tmp/video.mkv"), false);
});

test("probeImage and compressImage hit target sizes across formats", async () => {
  const { ffmpeg, ffprobe } = getToolPaths();
  assert.ok(ffmpeg && ffprobe, "bundled ffmpeg/ffprobe should be available");

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "compresssir-img-test-"));
  try {
    const src = path.join(dir, "sample.png");
    // Noise-rich testsrc creates a large PNG (~120 KB) so all lossy formats can compress well below it.
    execFileSync(ffmpeg, [
      "-y", "-hide_banner", "-loglevel", "error",
      "-f", "lavfi", "-i", "mandelbrot=size=320x240",
      "-frames:v", "1", src,
    ]);

    const info = await probeImage(src);
    assert.equal(info.width, 320);
    assert.equal(info.height, 240);
    assert.ok(info.sizeBytes > 15_000);

    const target = Math.floor(info.sizeBytes * 0.45);
    for (const [enc, ext] of [["jpeg", ".jpg"], ["webp", ".webp"], ["avif", ".avif"]]) {
      const out = path.join(dir, `out_${enc}${ext}`);
      const res = await compressImage({
        inputPath: src,
        outputPath: out,
        targetSizeBytes: target,
        encoder: enc,
      });
      assert.equal(res.outputPath, out);
      assert.ok(res.finalSizeBytes > 0 && res.finalSizeBytes <= target, `${enc} exceeded target`);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("probeVideo and compressVideo produce valid smaller MP4 output", async () => {
  const { ffmpeg, ffprobe } = getToolPaths();
  assert.ok(ffmpeg && ffprobe, "bundled ffmpeg/ffprobe should be available");

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "compresssir-vid-test-"));
  try {
    const src = path.join(dir, "sample.mp4");
    execFileSync(ffmpeg, [
      "-y", "-hide_banner", "-loglevel", "error",
      "-f", "lavfi", "-i", "testsrc2=size=320x240:rate=24:duration=2",
      "-c:v", "libx264", "-crf", "14", "-pix_fmt", "yuv420p",
      src,
    ]);

    const info = await probeVideo(src);
    assert.ok(info.durationSeconds >= 1.8);
    assert.ok(info.sizeBytes > 40_000);

    const out = path.join(dir, "compressed.mp4");
    const target = Math.floor(info.sizeBytes * 0.65);
    const res = await compressVideo({
      inputPath: src,
      outputPath: out,
      targetSizeBytes: target,
      encoder: "libx264",
    });
    assert.equal(res.outputPath, out);
    assert.ok(res.finalSizeBytes > 0 && res.finalSizeBytes < info.sizeBytes);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
