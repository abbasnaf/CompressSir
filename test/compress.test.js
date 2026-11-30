"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  CompressionError,
  computeBitrates,
  formatBytes,
  getEncoderArgs,
  getImageEncoderArgs,
  isImageFile,
  parseOutTimeSeconds,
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

test("getImageEncoderArgs builds lossless and lossy encoder arguments", () => {
  const lossy = getImageEncoderArgs("jpeg", 10, { durationSeconds: 2 });
  assert.ok(lossy.includes("-c:v"));
  assert.ok(lossy.includes("mjpeg"));
  assert.ok(lossy.includes("-qscale:v"));
  assert.ok(lossy.includes("10"));

  const lossless = getImageEncoderArgs("png", 5, {});
  assert.ok(lossless.includes("-c:v"));
  assert.ok(lossless.includes("png"));
  assert.ok(!lossless.includes("qscale:v"));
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
