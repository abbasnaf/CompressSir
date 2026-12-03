(() => {
  const $ = (id) => document.getElementById(id);

  const appRoot = document.querySelector(".app");
  const heroLead = $("hero-lead");
  const heroSub = $("hero-sub");
  const ffmpegBadge = $("ffmpeg-badge") || new Proxy({}, { set: () => true, get: () => "" });

  const modeSwitch = $("mode-switch");
  const modeVideoBtn = $("mode-video-btn");
  const modeImageBtn = $("mode-image-btn");
  const workbench = document.querySelector(".workbench");

  const sourcePaneTitle = $("source-pane-title");
  const sourcePaneSub = $("source-pane-sub");
  const pickBtn = $("pick-btn");
  const imagePickBtn = $("image-pick-btn");

  const dropZone = $("drop-zone");
  const dropEmpty = $("drop-empty");
  const fileInfo = $("file-info");
  const fileName = $("file-name");
  const filePathEl = $("file-path");
  const originalSizeEl = $("original-size");
  const durationEl = $("duration");
  const audioEl = $("audio");
  const videoPreview = $("video-preview");

  const imageDropZone = $("image-drop-zone");
  const imageDropEmpty = $("image-drop-empty");
  const imageFileInfo = $("image-file-info");
  const imageFileName = $("image-file-name");
  const imageFilePathEl = $("image-file-path");
  const imageOriginalSizeEl = $("image-original-size");
  const imageDimensionsEl = $("image-dimensions");
  const imageFormatEl = $("image-format");
  const imagePreview = $("image-preview");

  const probeError = $("probe-error");
  const probeErrorText = $("probe-error-text");
  const probeErrorClose = $("probe-error-close");
  const imageProbeError = $("image-probe-error");
  const imageProbeErrorText = $("image-probe-error-text");
  const imageProbeErrorClose = $("image-probe-error-close");

  const slider = $("size-slider");
  const targetPill = $("target-pill");
  const targetSizeLabel = $("target-size-label");
  const targetSizeSub = $("target-size-sub");
  const targetMbInput = $("target-mb-input");

  const encoderBlock = $("encoder-block");
  const encoderSelect = $("encoder-select");
  const encoderHelp = $("encoder-help");
  const imageFormatBlock = $("image-format-block");
  const imageFormatSelect = $("image-format-select");
  const imageFormatHelp = $("image-format-help");

  const outputPathInput = $("output-path");
  const outputBtn = $("output-btn");
  const compressBtn = $("compress-btn");
  const compressBtnLabel = $("compress-btn-label");
  const cancelBtn = $("cancel-btn");

  const statusIdle = $("status-idle");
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

  const VIDEO_EXTENSIONS = new Set([
    "mp4", "mkv", "mov", "avi", "webm", "m4v", "wmv", "flv", "ts", "mts", "m2ts", "mpg", "mpeg", "3gp", "ogv",
  ]);
  const IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "webp", "avif", "gif", "bmp"]);
  const IMAGE_EXT_MAP = {
    jpeg: ".jpg",
    png: ".png",
    webp: ".webp",
    avif: ".avif",
    gif: ".gif",
  };

  const stateByMode = {
    video: {
      file: null,
      targetMb: "",
      minMb: 1,
      maxMb: 100,
      stepMb: 1,
      outputPath: "",
      customOutput: false,
      encoder: "auto",
      probeError: "",
      result: null,
    },
    image: {
      file: null,
      targetMb: "",
      minMb: 0.001,
      maxMb: 100,
      stepMb: 0.001,
      outputPath: "",
      customOutput: false,
      encoder: "jpeg",
      probeError: "",
      result: null,
    },
  };

  let mode = "video";
  let lastOutputPath = null;
  let compressing = false;
  let compressStartMs = 0;
  let unsubProgress = null;
  let loadToken = 0;
  let modePanelTimer = null;

  function activeState() {
    return stateByMode[mode];
  }

  function errorMessage(error, fallback) {
    if (error && typeof error.message === "string" && error.message.trim()) return error.message;
    return fallback;
  }

  function formatDisplayBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes < 0) return "—";
    if (bytes === 0) return "0.0 MB";
    if (bytes < 1024 * 1024) {
      return `${Math.max(1, Math.round(bytes / 1024))} KB`;
    }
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

  function fileExtension(filePath) {
    const base = basename(filePath);
    const dot = base.lastIndexOf(".");
    return dot > 0 ? base.slice(dot + 1).toLowerCase() : "";
  }

  function stripExtension(filePath) {
    const dot = filePath.lastIndexOf(".");
    const sep = Math.max(filePath.lastIndexOf("/"), filePath.lastIndexOf("\\"));
    return dot > sep ? filePath.slice(0, dot) : filePath;
  }

  async function localFileUrl(filePath) {
    try {
      return window.api && typeof window.api.toFileUrl === "function"
        ? await window.api.toFileUrl(filePath)
        : "";
    } catch {
      return "";
    }
  }

  function clearVideoPreview() {
    if (!videoPreview) return;
    videoPreview.pause();
    videoPreview.removeAttribute("src");
    videoPreview.load();
    videoPreview.dataset.path = "";
    videoPreview.dataset.requestPath = "";
  }

  function clearImagePreview() {
    if (!imagePreview) return;
    imagePreview.removeAttribute("src");
    imagePreview.dataset.path = "";
    imagePreview.dataset.requestPath = "";
  }

  async function setVideoPreview(filePath) {
    if (!videoPreview || videoPreview.dataset.path === filePath || videoPreview.dataset.requestPath === filePath) return;
    videoPreview.dataset.requestPath = filePath;
    const url = await localFileUrl(filePath);
    if (!url) return;
    if (videoPreview.dataset.requestPath !== filePath) return;
    videoPreview.dataset.path = filePath;
    videoPreview.src = url;
    videoPreview.load();
  }

  async function setImagePreview(filePath) {
    if (!imagePreview || imagePreview.dataset.path === filePath || imagePreview.dataset.requestPath === filePath) return;
    imagePreview.dataset.requestPath = filePath;
    const url = await localFileUrl(filePath);
    if (!url) return;
    if (imagePreview.dataset.requestPath !== filePath) return;
    imagePreview.dataset.path = filePath;
    imagePreview.src = url;
  }

  if (videoPreview) {
    videoPreview.addEventListener("loadeddata", () => {
      try {
        videoPreview.currentTime = 0;
      } catch {
        // Some codecs do not allow seeking until metadata is fully ready.
      }
    });
  }

  function defaultVideoOutputPath(inputPath) {
    const base = stripExtension(inputPath);
    const ext = fileExtension(inputPath);
    return `${base}_compressed${ext === "mkv" ? ".mkv" : ".mp4"}`;
  }

  function defaultImageOutputPath(inputPath, encoderId) {
    const base = stripExtension(inputPath);
    const ext = IMAGE_EXT_MAP[encoderId] || ".jpg";
    return `${base}_compressed${ext}`;
  }

  function syncImageOutputExtension(encoderId) {
    const current = outputPathInput.value.trim();
    if (!current) return;
    const nextExt = IMAGE_EXT_MAP[encoderId] || ".jpg";
    const base = stripExtension(current);
    const nextPath = `${base}${nextExt}`;
    outputPathInput.value = nextPath;
    stateByMode.image.outputPath = nextPath;
  }

  function setModeNotice(targetMode, msg) {
    const clean = typeof msg === "string" ? msg.trim() : "";
    stateByMode[targetMode].probeError = clean;
    renderNotices();
  }

  function renderNotices() {
    const videoMsg = stateByMode.video.probeError;
    const imageMsg = stateByMode.image.probeError;

    probeErrorText.textContent = videoMsg;
    probeError.classList.toggle("hidden", mode !== "video" || !videoMsg);

    imageProbeErrorText.textContent = imageMsg;
    imageProbeError.classList.toggle("hidden", mode !== "image" || !imageMsg);
  }

  function setResult(type, title, body, outputPath, targetMode = mode) {
    stateByMode[targetMode].result = type ? { type, title, body, outputPath: outputPath || null } : null;
    if (targetMode === mode) renderResult();
  }

  function renderResult() {
    const res = activeState().result;
    if (!res || !res.type) {
      result.className = "result hidden";
      resultTitle.textContent = "";
      resultBody.textContent = "";
      resultActions.classList.add("hidden");
      lastOutputPath = null;
      return;
    }

    result.className = `result ${res.type}`;
    resultTitle.textContent = res.title;
    resultBody.textContent = res.body;
    if (res.type === "success" && res.outputPath) {
      lastOutputPath = res.outputPath;
      resultActions.classList.remove("hidden");
    } else {
      lastOutputPath = null;
      resultActions.classList.add("hidden");
    }
  }

  function clearResult(targetMode = mode) {
    setResult("", "", "", null, targetMode);
  }

  function updateSliderFill() {
    const min = Number(slider.min);
    const max = Number(slider.max);
    const val = Number(slider.value);
    const pct = max > min ? Math.max(0, Math.min(100, ((val - min) / (max - min)) * 100)) : 0;
    slider.style.setProperty("--pct", `${pct}%`);
  }

  function getTargetBytes() {
    const mb = Number(targetMbInput.value);
    if (!Number.isFinite(mb) || mb <= 0) return null;
    return Math.round(mb * 1024 * 1024);
  }

  function targetStep() {
    return activeState().stepMb || (mode === "image" ? 0.001 : 1);
  }

  function formatTargetMb(value, step = targetStep()) {
    if (!Number.isFinite(value)) return "";
    if (step >= 1) return String(Math.round(value));
    const decimals = step <= 0.001 ? 3 : step <= 0.01 ? 2 : 1;
    return value.toFixed(decimals).replace(/0+$/, "").replace(/\.$/, "");
  }

  function formatImageTypeLabel(info) {
    const ext = fileExtension(info.path);
    const map = { jpg: "JPEG", jpeg: "JPEG", png: "PNG", webp: "WebP", avif: "AVIF", gif: "GIF", bmp: "BMP" };
    if (map[ext]) return map[ext];
    return (info.format || "unknown").replace(/_pipe$/i, "").toUpperCase();
  }

  function setTargetPillState(state, text) {
    targetPill.textContent = text;
    targetPill.classList.toggle("is-empty", state === "empty");
    targetPill.classList.toggle("is-invalid", state === "invalid");
    targetPill.classList.toggle("is-active", state === "active");
  }

  function updateTargetUI() {
    const state = activeState();
    const source = state.file;
    if (!source) {
      targetSizeLabel.textContent = mode === "image" ? "Select an image" : "Select a video";
      targetSizeSub.textContent = "The slider will set your desired output size.";
      setTargetPillState("empty", "—");
      targetMbInput.classList.remove("is-invalid");
      slider.style.setProperty("--pct", "70%");
      validateReady();
      return;
    }

    const targetBytes = getTargetBytes();
    if (!targetBytes) {
      targetSizeLabel.textContent = "Enter target size";
      targetSizeSub.textContent = "Target size must be greater than 0.";
      setTargetPillState("invalid", "!");
      targetMbInput.classList.add("is-invalid");
      updateSliderFill();
      validateReady();
      return;
    }

    const original = source.sizeBytes;
    const rawPct = (targetBytes / original) * 100;
    const pct = Math.max(0, Math.min(100, rawPct));
    const saved = original - targetBytes;

    targetSizeLabel.textContent = formatDisplayBytes(targetBytes);
    if (saved > 0) {
      const displayPct = Math.max(1, Math.round(pct));
      setTargetPillState("active", `${displayPct}%`);
      targetMbInput.classList.remove("is-invalid");
      targetSizeSub.textContent = `About ${formatDisplayBytes(saved)} smaller (${Math.max(1, Math.round(100 - pct))}% reduction)`;
    } else if (saved === 0) {
      setTargetPillState("invalid", "100%");
      targetMbInput.classList.add("is-invalid");
      targetSizeSub.textContent = "Same as original — pick a smaller target.";
    } else {
      setTargetPillState("invalid", ">100%");
      targetMbInput.classList.add("is-invalid");
      targetSizeSub.textContent = "Larger than original — pick a smaller target.";
    }

    updateSliderFill();
    validateReady();
  }

  function validateReady() {
    const source = activeState().file;
    const targetBytes = getTargetBytes();
    const hasOutput = !!outputPathInput.value.trim();
    const ok = !!source && !!targetBytes && targetBytes > 0 && targetBytes < source.sizeBytes && hasOutput && !compressing;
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

  function syncControlAvailability() {
    const state = activeState();
    const hasFile = !!state.file;
    const locked = compressing;

    modeVideoBtn.disabled = locked;
    modeImageBtn.disabled = locked;
    pickBtn.disabled = locked;
    imagePickBtn.disabled = locked;

    dropZone.classList.toggle("is-disabled", locked);
    imageDropZone.classList.toggle("is-disabled", locked);
    dropZone.setAttribute("aria-disabled", String(locked));
    imageDropZone.setAttribute("aria-disabled", String(locked));

    slider.disabled = locked || !hasFile;
    targetMbInput.disabled = locked || !hasFile;
    outputBtn.disabled = locked || !hasFile;
    encoderSelect.disabled = mode !== "video" || locked || !hasFile;
    imageFormatSelect.disabled = mode !== "image" || locked || !hasFile;
  }

  function setCompressingState(on) {
    compressing = on;
    cancelBtn.disabled = false;
    cancelBtn.classList.toggle("hidden", !on);
    compressBtn.classList.toggle("hidden", on);
    progressWrap.classList.toggle("hidden", !on);

    if (on) {
      compressStartMs = Date.now();
      progressFill.style.width = "0%";
      progressPercent.textContent = "0%";
      progressText.textContent = mode === "image" ? "Optimizing image..." : "Preparing...";
      progressEta.textContent = "estimating...";
      progressWrap.setAttribute("aria-valuenow", "0");
      progressWrap.setAttribute("aria-valuetext", "0 percent");
    } else {
      compressStartMs = 0;
      progressFill.style.width = "0%";
      progressPercent.textContent = "0%";
      progressEta.textContent = "";
      progressText.textContent = "Preparing...";
      progressWrap.setAttribute("aria-valuenow", "0");
      progressWrap.removeAttribute("aria-valuetext");
    }

    syncControlAvailability();
    validateReady();
  }

  function renderSourcePaneForMode() {
    const vFile = stateByMode.video.file;
    if (vFile) {
      fileName.textContent = basename(vFile.path);
      fileName.title = basename(vFile.path);
      filePathEl.textContent = vFile.path;
      filePathEl.title = vFile.path;
      originalSizeEl.textContent = formatDisplayBytes(vFile.sizeBytes);
      durationEl.textContent = formatDuration(vFile.durationSeconds);
      audioEl.textContent = vFile.hasAudio ? "Yes" : "No audio";
      setVideoPreview(vFile.path);
      dropEmpty.classList.add("hidden");
      fileInfo.classList.remove("hidden");
      dropZone.classList.add("has-file");
    } else {
      clearVideoPreview();
      fileInfo.classList.add("hidden");
      dropEmpty.classList.remove("hidden");
      dropZone.classList.remove("has-file");
    }

    const iFile = stateByMode.image.file;
    if (iFile) {
      imageFileName.textContent = basename(iFile.path);
      imageFileName.title = basename(iFile.path);
      imageFilePathEl.textContent = iFile.path;
      imageFilePathEl.title = iFile.path;
      imageOriginalSizeEl.textContent = formatDisplayBytes(iFile.sizeBytes);
      imageDimensionsEl.textContent = iFile.width && iFile.height ? `${iFile.width} × ${iFile.height}` : "—";
      imageFormatEl.textContent = formatImageTypeLabel(iFile);
      setImagePreview(iFile.path);
      imageDropEmpty.classList.add("hidden");
      imageFileInfo.classList.remove("hidden");
      imageDropZone.classList.add("has-file");
    } else {
      clearImagePreview();
      imageFileInfo.classList.add("hidden");
      imageDropEmpty.classList.remove("hidden");
      imageDropZone.classList.remove("has-file");
    }
  }

  function applyStateToRightPane() {
    const state = activeState();
    if (state.file) {
      slider.min = String(state.minMb);
      slider.max = String(state.maxMb);
      slider.step = String(state.stepMb);
      slider.value = String(state.targetMb);

      targetMbInput.min = String(state.minMb);
      targetMbInput.max = String(state.maxMb);
      targetMbInput.step = String(state.stepMb);
      targetMbInput.value = formatTargetMb(Number(state.targetMb), state.stepMb);
      outputPathInput.value = state.outputPath;
    } else {
      slider.min = "1";
      slider.max = "100";
      slider.step = "1";
      slider.value = "70";
      targetMbInput.min = "1";
      targetMbInput.max = "100";
      targetMbInput.step = "1";
      targetMbInput.value = "";
      outputPathInput.value = "";
    }

    if (mode === "image") {
      imageFormatSelect.value = state.encoder || "jpeg";
      updateImageFormatHelp();
    } else {
      encoderSelect.value = state.encoder || "auto";
      updateEncoderHelp();
    }

    syncControlAvailability();
    updateTargetUI();
    renderResult();
  }

  function saveActiveControlsToState() {
    const state = activeState();
    if (state.file) {
      state.targetMb = targetMbInput.value || slider.value;
      state.outputPath = outputPathInput.value;
    }
    if (mode === "image") {
      state.encoder = imageFormatSelect.value || "jpeg";
    } else {
      state.encoder = encoderSelect.value || "auto";
    }
  }

  async function loadVideo(filePath) {
    if (typeof filePath !== "string" || !filePath.trim() || compressing) return;
    if (mode !== "video") setMode("video");

    const token = ++loadToken;
    const state = stateByMode.video;

    setModeNotice("video", "");
    clearResult("video");
    state.file = null;
    state.outputPath = "";
    state.customOutput = false;
    renderSourcePaneForMode();
    applyStateToRightPane();

    targetSizeLabel.textContent = "Reading video...";
    targetSizeSub.textContent = "Getting file details.";
    pickBtn.disabled = true;

    let res;
    try {
      res = await window.api.probeVideo(filePath);
    } catch (error) {
      res = { ok: false, error: errorMessage(error, "Failed to read video.") };
    }

    if (token !== loadToken) return;
    pickBtn.disabled = false;

    if (!res || !res.ok || !res.info) {
      const message = (res && res.error) || "Failed to read video.";
      setModeNotice("video", message);
      applyStateToRightPane();
      if (res && res.code === "FFMPEG_MISSING") {
        ffmpegBadge.textContent = "FFmpeg missing";
        ffmpegBadge.className = "badge err";
      }
      return;
    }

    ffmpegBadge.textContent = "FFmpeg ready";
    ffmpegBadge.className = "badge ok";

    const info = res.info;
    const originalMB = info.sizeBytes / (1024 * 1024);
    let minMB;
    let maxMB;
    let stepMB;
    let defaultMB;

    if (originalMB >= 5) {
      stepMB = 1;
      minMB = 1;
      maxMB = Math.floor(originalMB);
      defaultMB = Math.max(minMB, Math.min(maxMB - 1, Math.round(originalMB * 0.7)));
    } else {
      stepMB = originalMB < 1 ? 0.01 : 0.1;
      maxMB = Math.max(stepMB * 2, Number(originalMB.toFixed(2)));
      minMB = Math.min(maxMB - stepMB, Math.max(stepMB, Number((originalMB * 0.1).toFixed(2))));
      defaultMB = Number((originalMB * 0.7).toFixed(2));
      if (defaultMB >= originalMB) defaultMB = Math.max(minMB, Number((originalMB - stepMB).toFixed(2)));
      defaultMB = Math.max(minMB, defaultMB);
    }

    state.file = info;
    state.minMb = minMB;
    state.maxMb = maxMB;
    state.stepMb = stepMB;
    state.targetMb = formatTargetMb(defaultMB, stepMB);
    state.outputPath = defaultVideoOutputPath(info.path);
    state.customOutput = false;

    renderSourcePaneForMode();
    if (mode === "video") applyStateToRightPane();
  }

  async function loadImage(filePath) {
    if (typeof filePath !== "string" || !filePath.trim() || compressing) return;
    if (mode !== "image") setMode("image");

    const token = ++loadToken;
    const state = stateByMode.image;

    setModeNotice("image", "");
    clearResult("image");
    state.file = null;
    state.outputPath = "";
    state.customOutput = false;
    renderSourcePaneForMode();
    applyStateToRightPane();

    targetSizeLabel.textContent = "Reading image...";
    targetSizeSub.textContent = "Getting file details.";
    imagePickBtn.disabled = true;

    let res;
    try {
      res = await window.api.probeImage(filePath);
    } catch (error) {
      res = { ok: false, error: errorMessage(error, "Failed to read image.") };
    }

    if (token !== loadToken) return;
    imagePickBtn.disabled = false;

    if (!res || !res.ok || !res.info) {
      const message = (res && res.error) || "Failed to read image.";
      setModeNotice("image", message);
      applyStateToRightPane();
      if (res && res.code === "FFMPEG_MISSING") {
        ffmpegBadge.textContent = "FFmpeg missing";
        ffmpegBadge.className = "badge err";
      }
      return;
    }

    ffmpegBadge.textContent = "FFmpeg ready";
    ffmpegBadge.className = "badge ok";

    const info = res.info;
    const originalMB = info.sizeBytes / (1024 * 1024);
    const maxMB = Math.max(0.002, originalMB);
    const minMB = Math.min(maxMB - 0.001, Math.max(0.001, Number((originalMB * 0.05).toFixed(3))));
    let defaultMB = Number((originalMB * 0.7).toFixed(3));
    if (defaultMB >= originalMB) defaultMB = Math.max(0.001, Number((originalMB - 0.001).toFixed(3)));
    defaultMB = Math.max(minMB, defaultMB);

    state.file = info;
    state.minMb = minMB;
    state.maxMb = maxMB;
    state.stepMb = 0.001;
    state.targetMb = formatTargetMb(defaultMB);
    state.encoder = imageFormatSelect.value || state.encoder || "jpeg";
    state.outputPath = defaultImageOutputPath(info.path, state.encoder);
    state.customOutput = false;

    renderSourcePaneForMode();
    if (mode === "image") applyStateToRightPane();
  }

  async function openFilePicker() {
    if (compressing) return;
    if (mode === "image") {
      try {
        const filePath = await window.api.selectImage();
        if (filePath) await loadImage(filePath);
      } catch (error) {
        imagePickBtn.disabled = false;
        setModeNotice("image", errorMessage(error, "Could not open the image picker."));
      }
      return;
    }

    try {
      const filePath = await window.api.selectVideo();
      if (filePath) await loadVideo(filePath);
    } catch (error) {
      pickBtn.disabled = false;
      setModeNotice("video", errorMessage(error, "Could not open the file picker."));
    }
  }

  function handleDroppedFile(file) {
    if (!file || compressing) return;
    const filePath = (window.api && typeof window.api.getPathForFile === "function" && window.api.getPathForFile(file))
      || file.path
      || "";
    if (!filePath) {
      setModeNotice(mode, "Could not read the dropped file path. Use the Choose button instead.");
      return;
    }

    const ext = fileExtension(filePath);
    if (IMAGE_EXTENSIONS.has(ext)) {
      loadImage(filePath);
      return;
    }
    if (VIDEO_EXTENSIONS.has(ext)) {
      loadVideo(filePath);
      return;
    }
    setModeNotice(
      mode,
      `Unsupported file type (${ext ? `.${ext}` : "unknown"}). Drop a supported ${mode === "image" ? "image" : "video"} file.`
    );
  }

  function wireDropZone(zone) {
    zone.addEventListener("click", openFilePicker);
    zone.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        openFilePicker();
      }
    });
    zone.addEventListener("dragenter", (e) => {
      if (compressing) return;
      e.preventDefault();
      zone.classList.add("is-dragover");
    });
    zone.addEventListener("dragover", (e) => {
      if (compressing) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
      zone.classList.add("is-dragover");
    });
    zone.addEventListener("dragleave", (e) => {
      if (!zone.contains(e.relatedTarget)) zone.classList.remove("is-dragover");
    });
    zone.addEventListener("drop", (e) => {
      e.preventDefault();
      zone.classList.remove("is-dragover");
      if (compressing) return;
      const files = e.dataTransfer && e.dataTransfer.files;
      if (files && files.length > 0) handleDroppedFile(files[0]);
    });
  }

  document.addEventListener("dragover", (e) => e.preventDefault());
  document.addEventListener("drop", (e) => e.preventDefault());

  wireDropZone(dropZone);
  wireDropZone(imageDropZone);

  pickBtn.addEventListener("click", openFilePicker);
  imagePickBtn.addEventListener("click", openFilePicker);

  probeErrorClose.addEventListener("click", () => setModeNotice("video", ""));
  imageProbeErrorClose.addEventListener("click", () => setModeNotice("image", ""));

  modeVideoBtn.addEventListener("click", () => setMode("video"));
  modeImageBtn.addEventListener("click", () => setMode("image"));
  modeSwitch.addEventListener("keydown", (e) => {
    if (compressing) return;
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      e.preventDefault();
      const targetBtn = mode === "video" ? modeImageBtn : modeVideoBtn;
      setMode(mode === "video" ? "image" : "video");
      targetBtn.focus();
    }
  });

  slider.addEventListener("input", () => {
    const val = formatTargetMb(Number(slider.value));
    targetMbInput.value = val;
    activeState().targetMb = val;
    updateTargetUI();
  });

  targetMbInput.addEventListener("input", () => {
    const source = activeState().file;
    if (!source) return;
    const mb = Number(targetMbInput.value);
    const min = Number(slider.min);
    const max = Number(slider.max);
    if (Number.isFinite(mb)) {
      const step = targetStep();
      const clamped = Math.min(max, Math.max(min, Math.round(mb / step) * step));
      slider.value = String(clamped);
    }
    activeState().targetMb = targetMbInput.value;
    updateTargetUI();
  });

  targetMbInput.addEventListener("change", () => {
    const source = activeState().file;
    if (!source) return;
    let mb = Number(targetMbInput.value);
    const min = Number(slider.min);
    const max = Number(slider.max);
    if (!Number.isFinite(mb)) mb = Number(slider.value);
    const step = targetStep();
    mb = Math.min(max, Math.max(min, Math.round(mb / step) * step));
    const formatted = formatTargetMb(mb);
    targetMbInput.value = formatted;
    slider.value = String(mb);
    activeState().targetMb = formatted;
    updateTargetUI();
  });

  outputBtn.addEventListener("click", async () => {
    if (compressing) return;
    const state = activeState();
    if (!state.file) return;
    const def = outputPathInput.value
      || (mode === "image"
        ? defaultImageOutputPath(state.file.path, imageFormatSelect.value)
        : defaultVideoOutputPath(state.file.path));
    try {
      const chosen = await window.api.chooseOutput({
        defaultPath: def,
        mode,
        encoder: mode === "image" ? imageFormatSelect.value : encoderSelect.value,
      });
      if (chosen) {
        outputPathInput.value = chosen;
        state.outputPath = chosen;
        state.customOutput = true;
        validateReady();
      }
    } catch (error) {
      setResult("error", "Could not choose output", errorMessage(error, "The save dialog could not be opened."), null);
    }
  });

  compressBtn.addEventListener("click", async () => {
    const state = activeState();
    const source = state.file;
    if (!source || compressing) return;
    const targetBytes = getTargetBytes();
    const outputPath = outputPathInput.value.trim();
    const jobMode = mode;
    const encoderId = jobMode === "image" ? (imageFormatSelect.value || "jpeg") : (encoderSelect.value || "auto");
    if (!targetBytes || !outputPath) return;

    clearResult(jobMode);
    setCompressingState(true);

    if (unsubProgress) { unsubProgress(); unsubProgress = null; }
    try {
      unsubProgress = window.api.onCompressionProgress((data) => {
        const percentValue = Number(data && data.percent);
        const p = Number.isFinite(percentValue) ? Math.max(0, Math.min(100, percentValue)) : 0;
        progressFill.style.width = `${p.toFixed(1)}%`;
        progressPercent.textContent = `${Math.round(p)}%`;
        progressText.textContent = (data && data.message) || "Compressing...";
        progressWrap.setAttribute("aria-valuenow", String(Math.round(p)));
        progressWrap.setAttribute("aria-valuetext", `${Math.round(p)} percent, ${progressText.textContent}`);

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
      setResult("error", "Compression failed", errorMessage(error, "Could not listen for progress updates."), null, jobMode);
      return;
    }

    let res;
    try {
      res = jobMode === "image"
        ? await window.api.compressImage({
            inputPath: source.path,
            outputPath,
            targetSizeBytes: targetBytes,
            encoder: encoderId,
          })
        : await window.api.compressVideo({
            inputPath: source.path,
            outputPath,
            targetSizeBytes: targetBytes,
            encoder: encoderId,
          });
    } catch (error) {
      res = { ok: false, error: errorMessage(error, "Compression failed.") };
    }

    if (unsubProgress) { unsubProgress(); unsubProgress = null; }
    const elapsedSec = compressStartMs ? (Date.now() - compressStartMs) / 1000 : 0;
    setCompressingState(false);

    if (!res) res = { ok: false, error: "The compression process returned no result." };

    if (res.ok) {
      const saved = source.sizeBytes - res.finalSizeBytes;
      const summary = [`Final size ${formatDisplayBytes(res.finalSizeBytes)}`];
      if (saved > 0) summary.push(`saved ${formatDisplayBytes(saved)}`);
      else if (saved === 0) summary.push("same size as source");
      else summary.push("output is larger than source");
      if (elapsedSec >= 1) summary.push(`took ${formatDuration(elapsedSec)}`);
      else if (elapsedSec > 0) summary.push("took <1s");
      setResult("success", "Compression complete", summary.join(" · "), res.outputPath, jobMode);
    } else if (res.cancelled) {
      clearResult(jobMode);
      targetSizeSub.textContent = "Compression cancelled.";
    } else {
      setResult("error", "Compression failed", res.error || "Unknown error.", null, jobMode);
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
    const isAuto = (encoderSelect.value || "auto") === "auto";
    const isCpu = (encoderSelect.value || "auto") === "libx264";
    if (isAuto) {
      encoderHelp.textContent = "Recommended: uses NVIDIA, AMD, Intel Quick Sync, then CPU.";
      return;
    }
    encoderHelp.textContent = isCpu
      ? "CPU gives the best size accuracy. GPU is faster."
      : "Hardware encoding is faster, but the final size may vary.";
  }

  function updateImageFormatHelp() {
    if (!imageFormatHelp) return;
    const encoderId = imageFormatSelect.value || "jpeg";
    const hints = {
      jpeg: "Small photo export with automatic quality tuning.",
      webp: "Modern web compression with crisp quality at small sizes.",
      avif: "Smallest files with AV1 encoding; slightly slower to export.",
      png: "Lossless compression that keeps every pixel intact.",
      gif: "Optimized color palette to shrink animated or static GIFs.",
    };
    imageFormatHelp.textContent = hints[encoderId] || hints.jpeg;
  }

  function setStageActive(el, active) {
    if (!el) return;
    el.classList.toggle("is-inactive", !active);
    el.inert = !active;
    el.setAttribute("aria-hidden", String(!active));
  }

  function animateModeCopy(direction) {
    if (appRoot) appRoot.style.setProperty("--switch-dir", String(direction));
    const targets = [
      heroLead,
      heroSub,
      sourcePaneTitle,
      sourcePaneSub,
      targetSizeLabel,
      targetSizeSub,
      statusIdle,
      compressBtnLabel,
    ];
    for (const el of targets) {
      if (!el) continue;
      el.classList.remove("mode-copy-enter");
    }
    void (appRoot && appRoot.offsetWidth);
    for (const el of targets) {
      if (!el) continue;
      el.classList.add("mode-copy-enter");
    }
  }

  function animateModePanels() {
    if (!workbench) return;
    workbench.classList.remove("mode-panels-enter");
    void workbench.offsetWidth;
    workbench.classList.add("mode-panels-enter");
    clearTimeout(modePanelTimer);
    modePanelTimer = setTimeout(() => {
      workbench.classList.remove("mode-panels-enter");
    }, 360);
  }

  function setMode(next) {
    if (compressing) return;
    const nextMode = next === "image" ? "image" : "video";
    const changed = nextMode !== mode;
    if (changed) {
      saveActiveControlsToState();
      mode = nextMode;
    }

    const isImage = mode === "image";

    if (modeSwitch) modeSwitch.dataset.mode = mode;
    modeVideoBtn.classList.toggle("is-active", !isImage);
    modeImageBtn.classList.toggle("is-active", isImage);
    modeVideoBtn.setAttribute("aria-selected", String(!isImage));
    modeImageBtn.setAttribute("aria-selected", String(isImage));

    heroLead.textContent = isImage ? "Make images smaller." : "Make videos smaller.";
    heroSub.textContent = isImage
      ? "Pick an image, set a target size, and export in your preferred format."
      : "Pick a file, choose an exact target size, and export a clean compressed copy.";

    sourcePaneTitle.textContent = isImage ? "Source image" : "Source video";
    sourcePaneSub.textContent = isImage
      ? "Pick or drop the image you want to compress."
      : "Pick or drop the file you want to compress.";
    compressBtnLabel.textContent = isImage ? "Compress image" : "Compress video";
    statusIdle.textContent = isImage
      ? "Lossy formats auto-tune quality to hit your target size. PNG stays lossless."
      : "CPU uses 2-pass x264 for accurate output sizes. GPU encoding is faster, but the final size may vary.";

    setStageActive(pickBtn, !isImage);
    setStageActive(imagePickBtn, isImage);
    setStageActive(dropZone, !isImage);
    setStageActive(imageDropZone, isImage);
    setStageActive(encoderBlock, !isImage);
    setStageActive(imageFormatBlock, isImage);

    renderSourcePaneForMode();
    renderNotices();
    applyStateToRightPane();

    if (changed) {
      animateModeCopy(isImage ? 1 : -1);
      animateModePanels();
    }
  }

  encoderSelect.addEventListener("change", () => {
    stateByMode.video.encoder = encoderSelect.value || "auto";
    updateEncoderHelp();
  });

  imageFormatSelect.addEventListener("change", () => {
    const encoderId = imageFormatSelect.value || "jpeg";
    stateByMode.image.encoder = encoderId;
    if (stateByMode.image.file) {
      syncImageOutputExtension(encoderId);
    }
    updateImageFormatHelp();
    validateReady();
  });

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
        opt.value = "auto";
        opt.textContent = "Recommended (Automatic) — CPU";
        encoderSelect.appendChild(opt);
      }
      if (encoders.some((enc) => enc.id === stateByMode.video.encoder)) {
        encoderSelect.value = stateByMode.video.encoder;
      } else if (encoders.length) {
        stateByMode.video.encoder = encoders[0].id;
        encoderSelect.value = encoders[0].id;
      }
      syncControlAvailability();
      updateEncoderHelp();
    } catch (_) {
      encoderSelect.innerHTML = '<option value="auto">Recommended (Automatic) — CPU</option>';
      syncControlAvailability();
      updateEncoderHelp();
    }
  }

  async function loadImageEncoders() {
    try {
      const res = await window.api.getImageEncoders();
      const encoders = (res && res.encoders) ? res.encoders : [];
      imageFormatSelect.innerHTML = "";
      for (const enc of encoders) {
        const opt = document.createElement("option");
        opt.value = enc.id;
        opt.textContent = enc.label;
        if (enc.description) opt.title = enc.description;
        imageFormatSelect.appendChild(opt);
      }
      if (encoders.some((enc) => enc.id === stateByMode.image.encoder)) {
        imageFormatSelect.value = stateByMode.image.encoder;
      } else if (encoders.length) {
        stateByMode.image.encoder = encoders[0].id;
        imageFormatSelect.value = encoders[0].id;
      }
      syncControlAvailability();
      updateImageFormatHelp();
    } catch (_) {
      imageFormatSelect.innerHTML = '<option value="jpeg">JPEG (high quality)</option>';
      syncControlAvailability();
      updateImageFormatHelp();
    }
  }

  window.api.ffmpegStatus().then((res) => {
    if (!res || !res.available) {
      ffmpegBadge.textContent = "FFmpeg missing";
      ffmpegBadge.className = "badge err";
      if (res && res.message) {
        setModeNotice("video", res.message);
        setModeNotice("image", res.message);
      }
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

  setMode("video");
  loadEncoders();
  loadImageEncoders();
})();
