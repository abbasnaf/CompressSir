const { app, nativeImage } = require("electron");
const fs = require("fs");
const path = require("path");

const project = path.resolve(__dirname, "..");
const source = path.join(project, "renderer", "assets", "logo-1024.png");
const iconsDir = path.join(project, "build", "icons");

function pngAt(size) {
  const image = nativeImage.createFromPath(source);
  if (image.isEmpty()) throw new Error("Could not load " + source);
  const resized = size === 1024 ? image : image.resize({ width: size, height: size, quality: "best" });
  return resized.toPNG();
}

function writeIco(sizes) {
  const images = sizes.map((size) => ({ size, data: pngAt(size) }));
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  const entries = [];
  let offset = 6 + images.length * 16;
  for (const image of images) {
    const entry = Buffer.alloc(16);
    entry.writeUInt8(image.size >= 256 ? 0 : image.size, 0);
    entry.writeUInt8(image.size >= 256 ? 0 : image.size, 1);
    entry.writeUInt8(0, 2);
    entry.writeUInt8(0, 3);
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(image.data.length, 8);
    entry.writeUInt32LE(offset, 12);
    entries.push(entry);
    offset += image.data.length;
  }
  return Buffer.concat([header, ...entries, ...images.map((image) => image.data)]);
}

function writeIcns(sizes) {
  const chunks = sizes.map(({ type, size }) => {
    const data = pngAt(size);
    const header = Buffer.alloc(8);
    header.write(type, 0, 4, "ascii");
    header.writeUInt32BE(8 + data.length, 4);
    return Buffer.concat([header, data]);
  });
  const header = Buffer.alloc(8);
  header.write("icns", 0, 4, "ascii");
  header.writeUInt32BE(8 + chunks.reduce((sum, chunk) => sum + chunk.length, 0), 4);
  return Buffer.concat([header, ...chunks]);
}

app.whenReady().then(() => {
  fs.mkdirSync(iconsDir, { recursive: true });
  const sizes = [16, 24, 32, 48, 64, 128, 256, 512, 1024];
  for (const size of sizes) {
    fs.writeFileSync(path.join(iconsDir, `${size}x${size}.png`), pngAt(size));
  }

  fs.writeFileSync(path.join(project, "build", "icon.ico"), writeIco([16, 24, 32, 48, 64, 128, 256]));
  fs.writeFileSync(path.join(project, "build", "icon.icns"), writeIcns([
    { type: "icp4", size: 16 },
    { type: "icp5", size: 32 },
    { type: "icp6", size: 64 },
    { type: "ic07", size: 128 },
    { type: "ic08", size: 256 },
    { type: "ic09", size: 512 },
    { type: "ic10", size: 1024 },
    { type: "ic11", size: 32 },
    { type: "ic12", size: 64 },
    { type: "ic13", size: 256 },
    { type: "ic14", size: 512 },
  ]));

  fs.writeFileSync(path.join(project, "renderer", "assets", "logo-256.png"), pngAt(256));
  fs.copyFileSync(source, path.join(project, "build", "icon.png"));
  console.log("Icons written to build/ and renderer/assets/");
  app.quit();
}).catch((error) => { console.error(error); app.exit(1); });
