/**
 * Download the Cloudflare Tunnel helper used by the in-app sign-in tunnel.
 *
 * The standalone build embeds this binary in the executable, so end users do
 * not need to install cloudflared. Development uses the cached file from
 * vendor/ (run `npm run tunnel:setup`).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const vendorDir = path.join(root, "vendor");
const destination = path.join(vendorDir, "cloudflared-windows-amd64.exe");
const downloadUrl =
  "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe";
const MIN_SIZE = 10 * 1024 * 1024;

export async function ensureCloudflared() {
  if (process.platform !== "win32") {
    return null;
  }

  if (fs.existsSync(destination) && fs.statSync(destination).size >= MIN_SIZE) {
    return destination;
  }

  fs.mkdirSync(vendorDir, { recursive: true });
  console.log("[cloudflared] downloading the Windows tunnel helper...");

  const res = await fetch(downloadUrl, { redirect: "follow" });
  if (!res.ok) {
    throw new Error(`cloudflared download failed: ${res.status} ${res.statusText}`);
  }

  const bytes = Buffer.from(await res.arrayBuffer());
  if (bytes.length < MIN_SIZE) {
    throw new Error(`cloudflared download was unexpectedly small (${bytes.length} bytes)`);
  }

  const temporary = `${destination}.download`;
  fs.writeFileSync(temporary, bytes);
  fs.renameSync(temporary, destination);
  console.log(`[cloudflared] saved ${path.relative(root, destination)} (${(bytes.length / 1048576).toFixed(1)} MB)`);
  return destination;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  ensureCloudflared()
    .then((file) => {
      if (file) console.log(`[cloudflared] ready: ${path.relative(root, file)}`);
    })
    .catch((err) => {
      console.error(`[cloudflared] ${err.message}`);
      process.exitCode = 1;
    });
}
