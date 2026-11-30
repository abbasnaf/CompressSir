const { contextBridge, ipcRenderer } = require("electron");

function subscribe(channel, callback) {
  if (typeof callback !== "function") return () => {};
  const handler = (_event, data) => callback(data);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

contextBridge.exposeInMainWorld("api", {
  selectVideo: () => ipcRenderer.invoke("select-video"),
  probeVideo: (filePath) => ipcRenderer.invoke("probe-video", filePath),
  chooseOutput: (defaultPath) => ipcRenderer.invoke("choose-output", defaultPath),
  compressVideo: (payload) => ipcRenderer.invoke("compress-video", payload),
  cancelCompression: () => ipcRenderer.invoke("cancel-compression"),
  showInFolder: (filePath) => ipcRenderer.invoke("show-in-folder", filePath),
  ffmpegStatus: () => ipcRenderer.invoke("ffmpeg-status"),
  getEncoders: () => ipcRenderer.invoke("get-encoders"),
  onCompressionProgress: (callback) => subscribe("compression-progress", callback),
  onOpenVideo: (callback) => subscribe("menu-open-video", callback),
});
