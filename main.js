const { app, BrowserWindow, Menu, dialog, ipcMain, shell } = require("electron");
const path = require("path");
const { pathToFileURL } = require("url");
const fs = require("fs");
const {
  probeVideo,
  probeImage,
  compressVideo,
  compressImage,
  ffmpegAvailable,
  ffmpegMissingMessage,
  formatBytes,
  detectEncoders,
  getToolPaths,
  imageEncoders,
} = require("./src/compress");

const APP_NAME = "CompressSir";
const APP_ID = "com.compresssir.app";
const IS_MAC = process.platform === "darwin";

app.setName(APP_NAME);
if (process.platform === "win32") app.setAppUserModelId(APP_ID);

let mainWindow = null;
let activeCompression = null; // { cancel: fn }
let uiScale = null;
let scaleTimer = null;
let quitAfterCompression = false;

// The interface is designed for a 1084x661 content area. When the window grows
// (especially when maximized), scale the whole UI with Electron's zoom so type,
// controls and spacing all grow together instead of leaving a small centered card.
const UI_BASE = { width: 1084, height: 661 };
const UI_MAX_SCALE = 1.6;
const MAX_TARGET_BYTES = 1024 ** 4; // 1 TB

function appWindowForDialog() {
  return mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
}

function showMessageBox(options) {
  const win = appWindowForDialog();
  return win ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options);
}

function showMessageBoxSync(options) {
  const win = appWindowForDialog();
  return win ? dialog.showMessageBoxSync(win, options) : dialog.showMessageBoxSync(options);
}

function showOpenDialog(options) {
  const win = appWindowForDialog();
  return win ? dialog.showOpenDialog(win, options) : dialog.showOpenDialog(options);
}

function showSaveDialog(options) {
  const win = appWindowForDialog();
  return win ? dialog.showSaveDialog(win, options) : dialog.showSaveDialog(options);
}

function isTrustedSender(event) {
  return !!(
    event &&
    mainWindow &&
    !mainWindow.isDestroyed() &&
    !mainWindow.webContents.isDestroyed() &&
    event.sender === mainWindow.webContents
  );
}

ipcMain.handle("to-file-url", (event, filePath) => {
  if (!isTrustedSender(event)) return "";
  if (!isNonEmptyString(filePath) || !path.isAbsolute(filePath)) return "";
  const stat = safeStat(filePath);
  return stat && stat.isFile() ? pathToFileURL(filePath).toString() : "";
});

function safeStat(filePath) {
  try {
    return fs.statSync(filePath);
  } catch {
    return null;
  }
}

const IMAGE_OUTPUT_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".webp", ".avif", ".gif"]);
const IMAGE_ENCODER_EXTENSIONS = {
  jpeg: ".jpg",
  png: ".png",
  webp: ".webp",
  avif: ".avif",
  gif: ".gif",
};
const IMAGE_ENCODER_FILTERS = {
  jpeg: { name: "JPEG Image", extensions: ["jpg", "jpeg"] },
  png: { name: "PNG Image", extensions: ["png"] },
  webp: { name: "WebP Image", extensions: ["webp"] },
  avif: { name: "AVIF Image", extensions: ["avif"] },
  gif: { name: "GIF Image", extensions: ["gif"] },
};

function isMediaOutput(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  return ext === ".mp4" || ext === ".mkv" || IMAGE_OUTPUT_EXTENSIONS.has(ext);
}

async function confirmReplaceIfNeeded(existingStat, filePath) {
  if (!existingStat) return true;
  const choice = await showMessageBox({
    type: "warning",
    title: "Replace existing file?",
    message: "An output file already exists.",
    detail: filePath,
    buttons: ["Replace", "Cancel"],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  });
  return choice.response === 0;
}

function sendCompressionProgress(percent, message) {
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed()) return;
  try {
    mainWindow.webContents.send("compression-progress", { percent, message });
  } catch {
    // The window can be destroyed between the checks above and the send.
  }
}

function logError(error) {
  try {
    const logDir = app.getPath("userData");
    fs.mkdirSync(logDir, { recursive: true });
    fs.appendFileSync(
      path.join(logDir, "errors.log"),
      `[${new Date().toISOString()}] ${error && error.stack ? error.stack : String(error)}\n`
    );
  } catch {
    // Logging must never prevent the app from shutting down cleanly.
  }
}

process.on("uncaughtException", (error) => {
  logError(error);
  cancelActiveCompression();
  if (app.isReady()) {
    dialog.showErrorBox("CompressSir hit an unexpected error", String(error && error.message ? error.message : error));
  }
  app.exit(1);
});

process.on("unhandledRejection", (reason) => {
  logError(reason);
});

function applyUiScale() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) return;
  const [width, height] = mainWindow.getContentSize();
  if (!width || !height) return;
  const raw = Math.min(width / UI_BASE.width, height / UI_BASE.height);
  const factor = Math.max(1, Math.min(UI_MAX_SCALE, raw));
  if (uiScale !== null && Math.abs(factor - uiScale) < 0.005) return;
  mainWindow.webContents.setZoomFactor(factor);
  uiScale = factor;
}

function scheduleUiScale() {
  clearTimeout(scaleTimer);
  scaleTimer = setTimeout(applyUiScale, 80);
}

function focusMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function sendOpenVideo() {
  if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
    mainWindow.webContents.send("menu-open-video");
  }
}

function showAbout() {
  const tools = getToolPaths();
  showMessageBox({
    type: "info",
    title: `About ${APP_NAME}`,
    message: `${APP_NAME} ${app.getVersion()}`,
    detail: [
      "Compress videos to an exact target size.",
      "",
      `Electron ${process.versions.electron}`,
      `Chromium ${process.versions.chrome}`,
      `FFmpeg: ${tools.ffmpeg || "not found"}`,
      `FFprobe: ${tools.ffprobe || "not found"}`,
    ].join("\n"),
    buttons: ["OK"],
    noLink: true,
  });
}

function buildAppMenu() {
  const template = [
    ...(IS_MAC
      ? [
          {
            label: app.name,
            submenu: [
              { role: "about" },
              { type: "separator" },
              { role: "services" },
              { type: "separator" },
              { role: "hide" },
              { role: "hideOthers" },
              { role: "unhide" },
              { type: "separator" },
              { role: "quit" },
            ],
          },
        ]
      : []),
    {
      label: "File",
      submenu: [
        { label: "Open File…", accelerator: "CmdOrCtrl+O", click: sendOpenVideo },
        { type: "separator" },
        IS_MAC ? { role: "close" } : { role: "quit" },
      ],
    },
    { role: "editMenu" },
    ...(app.isPackaged ? [] : [{ role: "viewMenu" }]),
    { role: "windowMenu" },
    {
      label: "Help",
      submenu: [{ label: `About ${APP_NAME}`, click: showAbout }],
    },
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function cancelActiveCompression() {
  if (!activeCompression) return;
  try { activeCompression.cancel(); } catch { /* already finished */ }
}

function confirmQuitDuringCompression() {
  if (!activeCompression) return true;
  const choice = showMessageBoxSync({
    type: "warning",
    title: "Compression in progress",
    message: "A compression is still running.",
    detail: "Quitting now will cancel the compression and remove the partial output file.",
    buttons: ["Keep compressing", "Quit and cancel"],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  });
  return choice === 1;
}

function createWindow() {
  uiScale = null;
  mainWindow = new BrowserWindow({
    width: 1100,
    height: 700,
    minWidth: 860,
    minHeight: 640,
    backgroundColor: "#070708",
    icon: path.join(__dirname, "renderer", "assets", "logo-256.png"),
    title: APP_NAME,
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      devTools: !app.isPackaged,
    },
  });

  mainWindow.loadFile(path.join(__dirname, "renderer", "index.html")).catch((error) => {
    logError(error);
    dialog.showErrorBox("CompressSir could not start", String(error && error.message ? error.message : error));
    app.quit();
  });

  mainWindow.once("ready-to-show", () => {
    applyUiScale();
    mainWindow.show();
  });

  mainWindow.on("resize", scheduleUiScale);
  mainWindow.on("maximize", scheduleUiScale);
  mainWindow.on("unmaximize", scheduleUiScale);
  mainWindow.on("restore", scheduleUiScale);
  mainWindow.on("enter-full-screen", scheduleUiScale);
  mainWindow.on("leave-full-screen", scheduleUiScale);

  mainWindow.webContents.on("did-finish-load", () => {
    uiScale = null;
    scheduleUiScale();
  });

  mainWindow.on("close", (event) => {
    if (!activeCompression || quitAfterCompression) return;
    if (!confirmQuitDuringCompression()) {
      event.preventDefault();
      return;
    }
    cancelActiveCompression();
  });

  mainWindow.on("closed", () => {
    cancelActiveCompression();
    clearTimeout(scaleTimer);
    scaleTimer = null;
    mainWindow = null;
  });

  mainWindow.webContents.on("render-process-gone", (_event, details) => {
    cancelActiveCompression();
    logError(new Error(`Renderer process gone: ${details.reason} (exit code ${details.exitCode})`));
  });

  mainWindow.webContents.on("zoom-changed", (event) => {
    event.preventDefault();
  });

  mainWindow.webContents.setVisualZoomLevelLimits(1, 1).catch(() => {});

  mainWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));

  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (url !== mainWindow.webContents.getURL()) event.preventDefault();
  });

  mainWindow.webContents.on("will-redirect", (event) => {
    event.preventDefault();
  });

  mainWindow.webContents.on("will-attach-webview", (event) => {
    event.preventDefault();
  });

  mainWindow.webContents.session.setPermissionRequestHandler((_webContents, _permission, callback) => {
    callback(false);
  });
  mainWindow.webContents.session.setPermissionCheckHandler(() => false);

  mainWindow.webContents.on("before-input-event", (event, input) => {
    if (!app.isPackaged) return;
    const key = (input.key || "").toLowerCase();
    const mod = input.control || input.meta;
    const block =
      key === "f5" ||
      key === "f12" ||
      (mod && key === "r") ||
      (mod && input.shift && key === "i") ||
      (mod && ["+", "=", "-", "_", "0"].includes(key));
    if (block) event.preventDefault();
  });
}

function isNonEmptyString(value, maxLength = 4096) {
  return typeof value === "string" && value.trim().length > 0 && value.length <= maxLength;
}

function samePath(left, right) {
  const a = path.resolve(left);
  const b = path.resolve(right);
  return process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;
}

function videoFilters() {
  return [
    {
      name: "Videos",
      extensions: ["mp4", "mkv", "mov", "avi", "webm", "m4v", "wmv", "flv", "ts", "mts", "m2ts", "mpg", "mpeg", "3gp", "ogv"],
    },
    { name: "All Files", extensions: ["*"] },
  ];
}

function imageFilters() {
  return [
    { name: "Images", extensions: ["png", "jpg", "jpeg", "webp", "avif", "gif", "bmp"] },
    { name: "All Files", extensions: ["*"] },
  ];
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();

if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on("second-instance", focusMainWindow);

  app.whenReady().then(() => {
    app.setAboutPanelOptions({
      applicationName: APP_NAME,
      applicationVersion: app.getVersion(),
      version: app.getVersion(),
      copyright: `Copyright © ${new Date().getFullYear()} CompressSir`,
    });

    app.on("web-contents-created", (_event, contents) => {
      contents.setWindowOpenHandler(() => ({ action: "deny" }));
    });

    buildAppMenu();
    createWindow();

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  }).catch((error) => {
    logError(error);
    dialog.showErrorBox("CompressSir could not start", String(error && error.message ? error.message : error));
    app.quit();
  });
}

app.on("window-all-closed", () => {
  if (!IS_MAC) app.quit();
});

app.on("before-quit", (event) => {
  if (!activeCompression) return;
  if (quitAfterCompression) {
    event.preventDefault();
    return;
  }
  const hasWindow = mainWindow && !mainWindow.isDestroyed();
  if (hasWindow && !confirmQuitDuringCompression()) {
    event.preventDefault();
    return;
  }

  event.preventDefault();
  quitAfterCompression = true;
  cancelActiveCompression();

  // Give FFmpeg a moment to exit and clean up its temporary output before the
  // process disappears. The poll also protects against a stuck encoder.
  const deadline = Date.now() + 5000;
  const poll = setInterval(() => {
    if (!activeCompression || Date.now() > deadline) {
      clearInterval(poll);
      activeCompression = null;
      app.quit();
    }
  }, 100);
});

ipcMain.handle("select-video", async (event) => {
  if (!isTrustedSender(event)) return null;
  const dialogOptions = {
    title: "Select a video",
    properties: ["openFile"],
    filters: videoFilters(),
  };
  try {
    dialogOptions.defaultPath = app.getPath("videos");
  } catch {
    // Some Linux desktops do not define a Videos directory.
  }
  try {
    const res = await showOpenDialog(dialogOptions);
    if (res.canceled || !res.filePaths[0]) return null;
    return res.filePaths[0];
  } catch (error) {
    logError(error);
    return null;
  }
});

ipcMain.handle("probe-video", async (event, filePath) => {
  if (!isTrustedSender(event)) return { ok: false, error: "Unauthorized request." };
  try {
    if (!isNonEmptyString(filePath) || !path.isAbsolute(filePath)) {
      return { ok: false, error: "Invalid file path." };
    }
    if (!ffmpegAvailable()) {
      return { ok: false, error: ffmpegMissingMessage(), code: "FFMPEG_MISSING" };
    }
    const info = await probeVideo(filePath);
    return {
      ok: true,
      info: {
        path: info.path,
        sizeBytes: info.sizeBytes,
        sizeFormatted: formatBytes(info.sizeBytes),
        durationSeconds: info.durationSeconds,
        hasAudio: info.hasAudio,
      },
    };
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  }
});

ipcMain.handle("choose-output", async (event, options) => {
  if (!isTrustedSender(event)) return null;
  const opts = typeof options === "string" ? { defaultPath: options, mode: "video" } : (options || {});
  const isImage = opts.mode === "image";
  const encoderId = typeof opts.encoder === "string" && IMAGE_ENCODER_EXTENSIONS[opts.encoder] ? opts.encoder : "jpeg";
  const defaultExt = isImage ? IMAGE_ENCODER_EXTENSIONS[encoderId] : ".mp4";

  let suggested = isImage ? `compressed${defaultExt}` : "compressed.mp4";
  if (isNonEmptyString(opts.defaultPath)) {
    suggested = opts.defaultPath;
    if (!path.extname(suggested)) suggested += defaultExt;
  }

  let filters;
  if (isImage) {
    const primary = IMAGE_ENCODER_FILTERS[encoderId];
    const others = Object.entries(IMAGE_ENCODER_FILTERS)
      .filter(([id]) => id !== encoderId)
      .map(([, filter]) => filter);
    filters = primary ? [primary, ...others] : Object.values(IMAGE_ENCODER_FILTERS);
  } else {
    filters = [
      { name: "MP4 Video", extensions: ["mp4"] },
      { name: "Matroska Video", extensions: ["mkv"] },
    ];
  }

  try {
    const res = await showSaveDialog({
      title: isImage ? "Save compressed image" : "Save compressed video",
      defaultPath: suggested,
      filters,
    });
    if (res.canceled || !res.filePath) return null;
    return res.filePath;
  } catch (error) {
    logError(error);
    return null;
  }
});

ipcMain.handle("compress-video", async (event, payload) => {
  if (!isTrustedSender(event)) return { ok: false, error: "Unauthorized request." };
  if (activeCompression) {
    return { ok: false, error: "A compression is already in progress." };
  }

  const { inputPath, outputPath, targetSizeBytes, encoder } = payload || {};
  if (!isNonEmptyString(inputPath) || !isNonEmptyString(outputPath)) {
    return { ok: false, error: "Invalid compression request." };
  }
  if (!path.isAbsolute(inputPath) || !path.isAbsolute(outputPath)) {
    return { ok: false, error: "Invalid compression request." };
  }
  if (!Number.isFinite(targetSizeBytes) || targetSizeBytes <= 0 || targetSizeBytes > MAX_TARGET_BYTES) {
    return { ok: false, error: "Target size must be greater than 0 and smaller than 1 TB." };
  }
  const inputStat = safeStat(inputPath);
  if (!inputStat || !inputStat.isFile()) {
    return { ok: false, error: "The source file no longer exists." };
  }

  let finalOutput = outputPath;
  let extension = path.extname(finalOutput).toLowerCase();
  if (!extension) {
    finalOutput += ".mp4";
    extension = ".mp4";
  }
  if (extension !== ".mp4" && extension !== ".mkv") {
    return { ok: false, error: "Output file must use the .mp4 or .mkv extension." };
  }
  if (samePath(inputPath, finalOutput)) {
    return { ok: false, error: "Output path must be different from input path." };
  }
  const existingOutput = safeStat(finalOutput);
  if (existingOutput && !existingOutput.isFile()) {
    return { ok: false, error: "The output path is not a file." };
  }
  if (!ffmpegAvailable()) {
    return { ok: false, error: ffmpegMissingMessage(), code: "FFMPEG_MISSING" };
  }

  let cancelled = false;
  const job = { cancel: () => { cancelled = true; } };
  activeCompression = job;

  try {
    if (!(await confirmReplaceIfNeeded(existingOutput, finalOutput))) {
      return { ok: false, cancelled: true };
    }

    const result = await compressVideo({
      inputPath,
      outputPath: finalOutput,
      targetSizeBytes,
      encoder: typeof encoder === "string" ? encoder : "libx264",
      shouldCancel: () => cancelled,
      onProgress: sendCompressionProgress,
    });
    return {
      ok: true,
      outputPath: result.outputPath,
      finalSizeBytes: result.finalSizeBytes,
      finalSizeFormatted: formatBytes(result.finalSizeBytes),
    };
  } catch (err) {
    return { ok: false, error: err.message || String(err), cancelled };
  } finally {
    if (activeCompression === job) activeCompression = null;
  }
});

ipcMain.handle("select-image", async (event) => {
  if (!isTrustedSender(event)) return null;
  const dialogOptions = {
    title: "Select an image",
    properties: ["openFile"],
    filters: imageFilters(),
  };
  try {
    dialogOptions.defaultPath = app.getPath("pictures");
  } catch {
    // Some Linux desktops do not define a Pictures directory.
  }
  try {
    const res = await showOpenDialog(dialogOptions);
    if (res.canceled || !res.filePaths[0]) return null;
    return res.filePaths[0];
  } catch (error) {
    logError(error);
    return null;
  }
});

ipcMain.handle("probe-image", async (event, filePath) => {
  if (!isTrustedSender(event)) return { ok: false, error: "Unauthorized request." };
  try {
    if (!isNonEmptyString(filePath) || !path.isAbsolute(filePath)) {
      return { ok: false, error: "Invalid file path." };
    }
    if (!ffmpegAvailable()) {
      return { ok: false, error: ffmpegMissingMessage(), code: "FFMPEG_MISSING" };
    }
    const info = await probeImage(filePath);
    return {
      ok: true,
      info: {
        path: info.path,
        sizeBytes: info.sizeBytes,
        sizeFormatted: formatBytes(info.sizeBytes),
        width: info.width,
        height: info.height,
        format: info.format,
        durationSeconds: info.durationSeconds,
        hasAudio: info.hasAudio,
      },
    };
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  }
});

ipcMain.handle("get-image-encoders", async (event) => {
  if (!isTrustedSender(event)) return { ok: false, error: "Unauthorized request.", encoders: [] };
  try {
    const encoders = imageEncoders();
    return { ok: true, encoders };
  } catch (err) {
    return { ok: false, error: err.message || String(err), encoders: [{ id: "jpeg", label: "JPEG (high quality)", type: "lossy", description: "Small file size, slight quality loss", encoder: "mjpeg", ext: "jpg" }] };
  }
});

ipcMain.handle("compress-image", async (event, payload) => {
  if (!isTrustedSender(event)) return { ok: false, error: "Unauthorized request." };
  if (activeCompression) {
    return { ok: false, error: "A compression is already in progress." };
  }

  const { inputPath, outputPath, targetSizeBytes, encoder } = payload || {};
  if (!isNonEmptyString(inputPath) || !isNonEmptyString(outputPath)) {
    return { ok: false, error: "Invalid compression request." };
  }
  if (!path.isAbsolute(inputPath) || !path.isAbsolute(outputPath)) {
    return { ok: false, error: "Invalid compression request." };
  }
  if (!Number.isFinite(targetSizeBytes) || targetSizeBytes <= 0 || targetSizeBytes > MAX_TARGET_BYTES) {
    return { ok: false, error: "Target size must be greater than 0 and smaller than 1 TB." };
  }
  const inputStat = safeStat(inputPath);
  if (!inputStat || !inputStat.isFile()) {
    return { ok: false, error: "The source file no longer exists." };
  }

  const encoderId = typeof encoder === "string" && encoder ? encoder : "jpeg";
  if (!IMAGE_ENCODER_EXTENSIONS[encoderId]) {
    return { ok: false, error: "That image output format is not supported." };
  }

  let finalOutput = outputPath;
  let extension = path.extname(finalOutput).toLowerCase();
  if (!extension) {
    extension = IMAGE_ENCODER_EXTENSIONS[encoderId];
    finalOutput += extension;
  }
  if (!IMAGE_OUTPUT_EXTENSIONS.has(extension)) {
    return { ok: false, error: "Output file must use a supported image extension." };
  }
  const expectedExtension = IMAGE_ENCODER_EXTENSIONS[encoderId];
  const extensionMatchesEncoder = encoderId === "jpeg"
    ? extension === ".jpg" || extension === ".jpeg"
    : extension === expectedExtension;
  if (!extensionMatchesEncoder) {
    return {
      ok: false,
      error: `Output extension must match the selected ${encoderId.toUpperCase()} format.`,
    };
  }
  if (samePath(inputPath, finalOutput)) {
    return { ok: false, error: "Output path must be different from input path." };
  }
  const existingOutput = safeStat(finalOutput);
  if (existingOutput && !existingOutput.isFile()) {
    return { ok: false, error: "The output path is not a file." };
  }
  if (!ffmpegAvailable()) {
    return { ok: false, error: ffmpegMissingMessage(), code: "FFMPEG_MISSING" };
  }

  let cancelled = false;
  const job = { cancel: () => { cancelled = true; } };
  activeCompression = job;

  try {
    if (!(await confirmReplaceIfNeeded(existingOutput, finalOutput))) {
      return { ok: false, cancelled: true };
    }

    const result = await compressImage({
      inputPath,
      outputPath: finalOutput,
      targetSizeBytes,
      encoder: encoderId,
      shouldCancel: () => cancelled,
      onProgress: sendCompressionProgress,
    });
    return {
      ok: true,
      outputPath: result.outputPath,
      finalSizeBytes: result.finalSizeBytes,
      finalSizeFormatted: formatBytes(result.finalSizeBytes),
    };
  } catch (err) {
    return { ok: false, error: err.message || String(err), cancelled };
  } finally {
    if (activeCompression === job) activeCompression = null;
  }
});

ipcMain.handle("cancel-compression", async (event) => {
  if (!isTrustedSender(event)) return { ok: false, error: "Unauthorized request." };
  if (activeCompression) {
    activeCompression.cancel();
    return { ok: true };
  }
  return { ok: false, error: "No active compression." };
});

ipcMain.handle("show-in-folder", async (event, filePath) => {
  if (!isTrustedSender(event)) return { ok: false };
  if (!isNonEmptyString(filePath) || !isMediaOutput(filePath)) return { ok: false };
  const stat = safeStat(filePath);
  if (!stat || !stat.isFile()) return { ok: false };
  shell.showItemInFolder(filePath);
  return { ok: true };
});

ipcMain.handle("ffmpeg-status", async (event) => {
  if (!isTrustedSender(event)) return { available: false, message: "" };
  const available = ffmpegAvailable();
  return { available, message: available ? "" : ffmpegMissingMessage() };
});

ipcMain.handle("get-encoders", async (event) => {
  if (!isTrustedSender(event)) return { ok: false, error: "Unauthorized request.", encoders: [] };
  try {
    const encoders = await detectEncoders();
    return { ok: true, encoders };
  } catch (err) {
    return {
      ok: false,
      error: err.message || String(err),
      encoders: [
        {
          id: "auto",
          label: "Recommended (Automatic) — CPU",
          type: "auto",
          description: "Uses available hardware acceleration, then CPU",
          recommendedId: "libx264",
        },
        { id: "libx264", label: "CPU (H.264 / libx264)", type: "cpu", description: "Best size accuracy, slower" },
      ],
    };
  }
});
