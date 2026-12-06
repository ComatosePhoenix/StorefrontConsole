/**
 * Generate the Windows executable icon and the browser tab/app icons from
 * assets/icon-source.png.
 *
 *   npm run icons
 *
 * The generated files are checked in so a plain `npm run build:standalone`
 * does not need sharp. Run this script again whenever the artwork changes.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import pngToIco from "png-to-ico";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = path.join(root, "assets", "icon-source.png");
const publicDir = path.join(root, "public");
const workDir = path.join(root, "build", "icons");

// Windows uses 16/24/32/48 at common DPI scales and 256 for large views.
const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256];

async function renderPng(size) {
  return sharp(source)
    .resize(size, size, { fit: "cover", kernel: sharp.kernel.lanczos3 })
    .png()
    .toBuffer();
}

export async function generateIcons() {
  if (!fs.existsSync(source)) {
    throw new Error(`Icon source not found: ${path.relative(root, source)}`);
  }

  const metadata = await sharp(source).metadata();
  if (metadata.width !== metadata.height) {
    throw new Error(
      `Icon source must be square; got ${metadata.width}x${metadata.height}.`,
    );
  }

  fs.mkdirSync(publicDir, { recursive: true });
  fs.mkdirSync(workDir, { recursive: true });

  const pngTargets = [
    ["favicon-16x16.png", 16],
    ["favicon-32x32.png", 32],
    ["favicon-48x48.png", 48],
    ["apple-touch-icon.png", 180],
    ["icon-192.png", 192],
    ["icon-512.png", 512],
  ];

  for (const [name, size] of pngTargets) {
    fs.writeFileSync(path.join(publicDir, name), await renderPng(size));
  }

  // Build a multi-resolution ICO for Explorer, the taskbar and the console
  // window. PNG-backed entries keep the 256px layer small.
  const icoPngs = [];
  for (const size of ICO_SIZES) {
    const file = path.join(workDir, `icon-${size}.png`);
    fs.writeFileSync(file, await renderPng(size));
    icoPngs.push(file);
  }

  const ico = await pngToIco(icoPngs);
  fs.writeFileSync(path.join(publicDir, "favicon.ico"), ico);
  fs.writeFileSync(path.join(root, "assets", "StorefrontConsole.ico"), ico);

  console.log(
    `[icons] wrote public favicon + app icons and assets/StorefrontConsole.ico ` +
      `(${ICO_SIZES.join(", ")}px)`,
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  generateIcons().catch((err) => {
    console.error(`[icons] ${err.message}`);
    process.exitCode = 1;
  });
}
