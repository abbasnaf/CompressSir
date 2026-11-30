const { app, BrowserWindow, nativeImage } = require("electron");
const fs = require("fs");
const path = require("path");

app.disableHardwareAcceleration();

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 1024,
    height: 1024,
    useContentSize: true,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    webPreferences: { backgroundThrottling: false, offscreen: false },
  });
  win.webContents.setBackgroundThrottling(false);
  await win.loadFile(path.join(__dirname, "icon.html"));
  await new Promise((resolve) => setTimeout(resolve, 400));
  const image = await win.webContents.capturePage({ x: 0, y: 0, width: 1024, height: 1024 });
  const out = path.join(__dirname, "logo-1024.png");
  fs.writeFileSync(out, image.toPNG());
  const check = nativeImage.createFromPath(out);
  const size = check.getSize();
  const bitmap = check.getBitmap();
  const alphaAt = (x, y) => bitmap[(y * size.width + x) * 4 + 3];
  console.log(JSON.stringify({ out, size, cornerAlpha: alphaAt(0, 0), centerAlpha: alphaAt(512, 512) }));
  app.quit();
}).catch((err) => { console.error(err); app.exit(1); });
