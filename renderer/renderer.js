(() => {
  const $ = (id) => document.getElementById(id);

  const pickBtn = $("pick-btn");
  const dropZone = $("drop-zone");
  const dropEmpty = $("drop-empty");
  const fileInfo = $("file-info");
  const fileName = $("file-name");
  const filePathEl = $("file-path");
  const originalSizeEl = $("original-size");
  const durationEl = $("duration");
  const audioEl = $("audio");
  const probeError = $("probe-error");

  const slider = $("size-slider");
  const targetPill = $("target-pill");
  const targetSizeLabel = $("target-size-label");
  const targetSizeSub = $("target-size-sub");
  const targetMbInput = $("target-mb-input");

  const outputPathInput = $("output-path");
  const outputBtn = $("output-btn");
  const encoderSelect = $("encoder-select");
  const encoderHelp = $("encoder-help");
  const compressBtn = $("compress-btn");
  const cancelBtn = $("cancel-btn");

  const progressWrap = $("progress-wrap");
  const progressText = $("progress-text");
  const progressPercent = $("progress-percent");
  const progressEta = $("progress-eta");
  const progressFill = $("progress-fill");

  const result = $("result");
  const resultTitle = $("result-title");
  const resultBody = $("result-body");
  const resultActions = $("result-actions");
  const showFolderBtn = $("show-folder-btn");
  const ffmpegBadge = $("ffmpeg-badge");

  let currentFile = null; // { path, sizeBytes, durationSeconds, hasAudio }
  let lastOutputPath = null;
  let compressing = false;
  let compressStartMs = 0;
  let unsubProgress = null;
  let loadToken = 0;

  function errorMessage(error, fallback) {
    if (error && typeof error.message === "string" && error.message.trim()) return error.message;
    return fallback;
  }

  function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes < 0) return "—";
    const mb = bytes / (1024 * 1024);
    if (mb >= 1024) return `${(mb / 1024).toFixed(2)} GB`;
    return `${mb.toFixed(1)} MB`;
  }

  function formatDuration(totalSeconds) {
    if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) return "—";
    const s = Math.round(totalSeconds);
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
    return `${m}:${String(sec).padStart(2, "0")}`;
  }

  function basename(p) {
    return p.split(/[\\/]/).pop() || p;
  }

  function defaultOutputPath(inputPath) {
    const dot = inputPath.lastIndexOf(".");
    const sep = Math.max(inputPath.lastIndexOf("/"), inputPath.lastIndexOf("\\"));
    const base = dot > sep ? inputPath.slice(0, dot) : inputPath;
    const sourceExt = dot > sep ? inputPath.slice(dot).toLowerCase() : "";
    const outputExt = sourceExt === ".mkv" ? ".mkv" : ".mp4";
    return base + "_compressed" + outputExt;
  }

  function setProbeError(msg) {
    if (msg) {
      probeError.textContent = msg;
      probeError.classList.remove("hidden");
    } else {
      probeError.textContent = "";
      probeError.classList.add("hidden");
    }
  }

  function setResult(type, title, body, outputPath) {
    result.className = "result " + (type || "");
    if (!type) { result.classList.add("hidden"); return; }
    result.classList.remove("hidden");
    resultTitle.textContent = title;
    resultBody.textContent = body;
    if (type === "success" && outputPath) {
      lastOutputPath = outputPath;
      resultActions.classList.remove("hidden");
    } else {
      resultActions.classList.add("hidden");
    }
  }

  function clearResult() { setResult("", "", "", null); }

  function updateSliderFill() {
    const min = Number(slider.min);
    const max = Number(slider.max);
    const val = Number(slider.value);
    const pct = max > min ? ((val - min) / (max - min)) * 100 : 0;
    slider.style.setProperty("--pct", pct + "%");
  }

  function getTargetBytes() {
    const mb = Number(targetMbInput.value);
    if (!Number.isFinite(mb) || mb <= 0) return null;
    return Math.round(mb * 1024 * 1024);
  }

  function updateTargetUI() {
    if (!currentFile) return;
    const targetBytes = getTargetBytes();
    if (!targetBytes) return;
    const original = currentFile.sizeBytes;
    const pct = Math.max(0, Math.min(100, (targetBytes / original) * 100));
    const saved = original - targetBytes;
    targetSizeLabel.textContent = formatBytes(targetBytes);
    targetPill.textContent = `${Math.round(pct)}%`;
    if (saved > 0) {
      targetSizeSub.textContent = `About ${formatBytes(saved)} smaller (${(100 - pct).toFixed(0)}% reduction)`;
    } else if (saved === 0) {
      targetSizeSub.textContent = "Same as original size.";
    } else {
      targetSizeSub.textContent = "Larger than original — compression not useful.";
    }
    updateSliderFill();
    validateReady();
  }

  function validateReady() {
    const targetBytes = getTargetBytes();
    const hasOutput = !!outputPathInput.value.trim();
    const ok = !!currentFile && targetBytes > 0 && targetBytes < currentFile.sizeBytes && hasOutput && !compressing;
    compressBtn.disabled = !ok;
  }

  function formatEta(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) return "";
    const s = Math.round(seconds);
    if (s < 5) return "a few seconds left";
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    if (h > 0) return `~${h}h ${m}m left`;
    if (m > 0) return `~${m}m ${sec}s left`;
    return `~${sec}s left`;
  }

  function setCompressingState(on) {
    compressing = on;
    pickBtn.disabled = on;
    slider.disabled = on || !currentFile;
    targetMbInput.disabled = on || !currentFile;
    outputBtn.disabled = on || !currentFile;
    encoderSelect.disabled = on || !currentFile;
    cancelBtn.disabled = false;
    cancelBtn.classList.toggle("hidden", !on);
    compressBtn.classList.toggle("hidden", on);
    progressWrap.classList.toggle("hidden", !on);
    if (on) {
      compressStartMs = Date.now();
      progressEta.textContent = "estimating...";
    } else {
      compressStartMs = 0;
      progressFill.style.width = "0%";
      progressPercent.textContent = "0%";
      progressEta.textContent = "";
      progressText.textContent = "Preparing...";
    }
    validateReady();
  }

  async function loadVideo(filePath) {
    if (typeof filePath !== "string" || !filePath.trim()) return;
    const token = ++loadToken;

    setProbeError(null);
    clearResult();
    currentFile = null;
    lastOutputPath = null;
    setCompressingState(false);

    fileInfo.classList.add("hidden");
    dropEmpty.classList.remove("hidden");
    dropZone.classList.remove("has-file");
    targetSizeLabel.textContent = "Reading video...";
    targetSizeSub.textContent = "Getting file details.";
    targetPill.textContent = "—";
    slider.disabled = true;
    targetMbInput.disabled = true;
    outputBtn.disabled = true;
    encoderSelect.disabled = true;
    outputPathInput.value = "";
    compressBtn.disabled = true;
    pickBtn.disabled = true;

    let res;
    try {
      res = await window.api.probeVideo(filePath);
    } catch (error) {
      res = { ok: false, error: errorMessage(error, "Failed to read video.") };
    }

    // A newer selection may have started while this probe was running.
    if (token !== loadToken) return;
    pickBtn.disabled = false;

    if (!res || !res.ok || !res.info) {
      const message = (res && res.error) || "Failed to read video.";
      setProbeError(message);
      targetSizeLabel.textContent = "Select a video";
      targetSizeSub.textContent = "The slider will set your desired output size.";
      if (res && res.code === "FFMPEG_MISSING") {
        ffmpegBadge.textContent = "FFmpeg missing";
        ffmpegBadge.className = "badge err";
      }
      return;
    }

    ffmpegBadge.textContent = "FFmpeg ready";
    ffmpegBadge.className = "badge ok";

    const info = res.info;
    currentFile = info;

    fileName.textContent = basename(info.path);
    fileName.title = basename(info.path);
    filePathEl.textContent = info.path;
    filePathEl.title = info.path;
    originalSizeEl.textContent = info.sizeFormatted || formatBytes(info.sizeBytes);
    durationEl.textContent = formatDuration(info.durationSeconds);
    audioEl.textContent = info.hasAudio ? "Yes" : "No audio";

    dropEmpty.classList.add("hidden");
    fileInfo.classList.remove("hidden");
    dropZone.classList.add("has-file");

    const originalMB = info.sizeBytes / (1024 * 1024);
    const maxMB = Math.max(1, Math.floor(originalMB));
    const minMB = 1;
    // Default: 70% of original, but at least minMB and at most maxMB-1
    let defaultMB = Math.round(originalMB * 0.7);
    defaultMB = Math.min(defaultMB, maxMB - 1);
    defaultMB = Math.max(defaultMB, minMB);
    // If original is tiny, keep it sensible
    if (maxMB <= 1) defaultMB = 1;

    slider.min = String(minMB);
    slider.max = String(maxMB);
    slider.value = String(defaultMB);
    slider.disabled = false;

    targetMbInput.min = String(minMB);
    targetMbInput.max = String(maxMB);
    targetMbInput.value = String(defaultMB);
    targetMbInput.disabled = false;

    outputPathInput.value = defaultOutputPath(info.path);
    outputBtn.disabled = false;
    encoderSelect.disabled = false;

    updateTargetUI();
  }

  async function openFilePicker() {
    if (compressing) return;
    try {
      const filePath = await window.api.selectVideo();
      if (filePath) await loadVideo(filePath);
    } catch (error) {
      if (!currentFile) pickBtn.disabled = false;
      setProbeError(errorMessage(error, "Could not open the file picker."));
    }
  }

  pickBtn.addEventListener("click", openFilePicker);
  dropZone.addEventListener("click", (e) => {
    if (e.target.closest("#pick-btn")) return;
    openFilePicker();
  });
  dropZone.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      openFilePicker();
    }
  });

  slider.addEventListener("input", () => {
    targetMbInput.value = slider.value;
    updateTargetUI();
  });

  targetMbInput.addEventListener("input", () => {
    if (!currentFile) return;
    let mb = Number(targetMbInput.value);
    const min = Number(slider.min);
    const max = Number(slider.max);
    if (Number.isFinite(mb)) {
      const clamped = Math.min(max, Math.max(min, Math.round(mb)));
      slider.value = String(clamped);
    }
    updateTargetUI();
  });

  targetMbInput.addEventListener("change", () => {
    if (!currentFile) return;
    let mb = Number(targetMbInput.value);
    const min = Number(slider.min);
    const max = Number(slider.max);
    if (!Number.isFinite(mb)) mb = Number(slider.value);
    mb = Math.min(max, Math.max(min, Math.round(mb)));
    targetMbInput.value = String(mb);
    slider.value = String(mb);
    updateTargetUI();
  });

  outputBtn.addEventListener("click", async () => {
    if (compressing) return;
    const def = outputPathInput.value || (currentFile ? defaultOutputPath(currentFile.path) : undefined);
    try {
      const chosen = await window.api.chooseOutput(def);
      if (chosen) {
        outputPathInput.value = chosen;
        validateReady();
      }
    } catch (error) {
      setResult("error", "Could not choose output", errorMessage(error, "The save dialog could not be opened."), null);
    }
  });

  compressBtn.addEventListener("click", async () => {
    if (!currentFile || compressing) return;
    const targetBytes = getTargetBytes();
    const outputPath = outputPathInput.value.trim();
    if (!targetBytes || !outputPath) return;

    clearResult();
    setCompressingState(true);

    if (unsubProgress) { unsubProgress(); unsubProgress = null; }
    try {
      unsubProgress = window.api.onCompressionProgress((data) => {
        const percentValue = Number(data && data.percent);
        const p = Number.isFinite(percentValue) ? Math.max(0, Math.min(100, percentValue)) : 0;
        progressFill.style.width = p.toFixed(1) + "%";
        progressPercent.textContent = `${Math.round(p)}%`;
        progressText.textContent = (data && data.message) || "Compressing...";

        if (p >= 100) {
          progressEta.textContent = "finishing...";
        } else if (compressStartMs && p >= 0.5) {
          const elapsedSec = (Date.now() - compressStartMs) / 1000;
          if (elapsedSec >= 1) {
            const remainingSec = (elapsedSec / p) * (100 - p);
            progressEta.textContent = formatEta(remainingSec);
          } else {
            progressEta.textContent = "estimating...";
          }
        } else {
          progressEta.textContent = "estimating...";
        }
      });
    } catch (error) {
      unsubProgress = null;
      setCompressingState(false);
      setResult("error", "Compression failed", errorMessage(error, "Could not listen for progress updates."), null);
      return;
    }

    let res;
    try {
      res = await window.api.compressVideo({
        inputPath: currentFile.path,
        outputPath,
        targetSizeBytes: targetBytes,
        encoder: encoderSelect.value || "libx264",
      });
    } catch (error) {
      res = { ok: false, error: errorMessage(error, "Compression failed.") };
    }

    if (unsubProgress) { unsubProgress(); unsubProgress = null; }
    const elapsedSec = compressStartMs ? (Date.now() - compressStartMs) / 1000 : 0;
    setCompressingState(false);

    if (!res) res = { ok: false, error: "The compression process returned no result." };

    if (res.ok) {
      const saved = currentFile.sizeBytes - res.finalSizeBytes;
      const summary = [`Final size ${res.finalSizeFormatted || formatBytes(res.finalSizeBytes)}`];
      if (saved > 0) summary.push(`saved ${formatBytes(saved)}`);
      else summary.push("output is larger than expected");
      if (elapsedSec > 0) summary.push(`took ${formatDuration(elapsedSec)}`);
      setResult("success", "Compression complete", summary.join(" · "), res.outputPath);
    } else if (res.cancelled) {
      setResult("", "", "", null);
      targetSizeSub.textContent = "Compression cancelled.";
    } else {
      setResult("error", "Compression failed", res.error || "Unknown error.", null);
      if (res.code === "FFMPEG_MISSING") {
        ffmpegBadge.textContent = "FFmpeg missing";
        ffmpegBadge.className = "badge err";
      }
    }
  });

  cancelBtn.addEventListener("click", async () => {
    cancelBtn.disabled = true;
    try {
      await window.api.cancelCompression();
    } catch (_) {
      // The encoder may have finished between the click and the IPC call.
    } finally {
      cancelBtn.disabled = false;
    }
  });

  showFolderBtn.addEventListener("click", async () => {
    if (!lastOutputPath) return;
    try {
      await window.api.showInFolder(lastOutputPath);
    } catch (_) {
      // Nothing actionable for the user if the file manager refuses to open.
    }
  });

  function updateEncoderHelp() {
    if (!encoderHelp) return;
    const isCpu = (encoderSelect.value || "libx264") === "libx264";
    encoderHelp.textContent = isCpu
      ? "CPU gives the best size accuracy. GPU is faster."
      : "Hardware encoding is faster, but the final size may vary.";
  }
  encoderSelect.addEventListener("change", updateEncoderHelp);

  async function loadEncoders() {
    try {
      const res = await window.api.getEncoders();
      const encoders = (res && res.encoders) ? res.encoders : [];
      encoderSelect.innerHTML = "";
      for (const enc of encoders) {
        const opt = document.createElement("option");
        opt.value = enc.id;
        opt.textContent = enc.label;
        if (enc.description) opt.title = enc.description;
        encoderSelect.appendChild(opt);
      }
      if (!encoders.length) {
        const opt = document.createElement("option");
        opt.value = "libx264";
        opt.textContent = "CPU (H.264 / libx264)";
        encoderSelect.appendChild(opt);
      }
      encoderSelect.disabled = !currentFile;
      updateEncoderHelp();
    } catch (_) {
      encoderSelect.innerHTML = '<option value="libx264">CPU (H.264 / libx264)</option>';
      encoderSelect.disabled = !currentFile;
      updateEncoderHelp();
    }
  }

  // Initial FFmpeg status hint
  window.api.ffmpegStatus().then((res) => {
    if (!res || !res.available) {
      ffmpegBadge.textContent = "FFmpeg missing";
      ffmpegBadge.className = "badge err";
      if (res && res.message) setProbeError(res.message);
    } else {
      ffmpegBadge.textContent = "FFmpeg ready";
      ffmpegBadge.className = "badge ok";
    }
  }).catch(() => {});

  try {
    window.api.onOpenVideo(() => { openFilePicker(); });
  } catch (_) {
    // Older preload scripts may not expose the menu bridge.
  }

  window.addEventListener("beforeunload", () => {
    if (unsubProgress) {
      unsubProgress();
      unsubProgress = null;
    }
  });

  loadEncoders();
})();
