const { contextBridge, ipcRenderer, webUtils } = require("electron");

function subscribe(channel, callback) {
  if (typeof callback !== "function") return () => {};
  const handler = (_event, data) => callback(data);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

contextBridge.exposeInMainWorld("api", {
  toFileUrl: (filePath) => ipcRenderer.invoke("to-file-url", filePath),
  getPathForFile: (file) => {
    try {
      return webUtils && typeof webUtils.getPathForFile === "function" ? webUtils.getPathForFile(file) : "";
    } catch {
      return "";
    }
  },
  selectVideo: () => ipcRenderer.invoke("select-video"),
  probeVideo: (filePath) => ipcRenderer.invoke("probe-video", filePath),
  chooseOutput: (options) => ipcRenderer.invoke("choose-output", options),
  compressVideo: (payload) => ipcRenderer.invoke("compress-video", payload),
  cancelCompression: () => ipcRenderer.invoke("cancel-compression"),
  showInFolder: (filePath) => ipcRenderer.invoke("show-in-folder", filePath),
  ffmpegStatus: () => ipcRenderer.invoke("ffmpeg-status"),
  getEncoders: () => ipcRenderer.invoke("get-encoders"),
  selectImage: () => ipcRenderer.invoke("select-image"),
  probeImage: (filePath) => ipcRenderer.invoke("probe-image", filePath),
  getImageEncoders: () => ipcRenderer.invoke("get-image-encoders"),
  compressImage: (payload) => ipcRenderer.invoke("compress-image", payload),
  onCompressionProgress: (callback) => subscribe("compression-progress", callback),
  onOpenVideo: (callback) => subscribe("menu-open-video", callback),
});
