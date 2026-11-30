"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { CompressionError, computeBitrates, formatBytes } = require("../src/compress");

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
