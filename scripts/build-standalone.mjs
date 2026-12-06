/**
 * Build a single-file executable for non-technical users.
 *
 *   npm run build:standalone
 *
 * The script:
 *   1. builds the React client into dist/,
 *   2. bundles the TypeScript server into one CommonJS file,
 *   3. embeds dist/ as Node SEA assets,
 *   4. injects the blob into a copy of the current node.exe with postject.
 *
 * Output: release/StorefrontConsole.exe plus .env.example, README.txt and
 * (on first launch) a data/ folder beside the executable.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { rcedit } from "rcedit";
import { ensureCloudflared } from "./fetch-cloudflared.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const buildDir = path.join(root, "build", "standalone");
const releaseDir = path.join(root, "release");
const distDir = path.join(root, "dist");
const serverBundle = path.join(buildDir, "server.cjs");
const seaBlob = path.join(buildDir, "sea-prep.blob");
const seaConfigPath = path.join(buildDir, "sea-config.json");

const isWindows = process.platform === "win32";
const exeName = isWindows ? "StorefrontConsole.exe" : "StorefrontConsole";
const exePath = path.join(releaseDir, exeName);
const iconPath = path.join(root, "assets", "StorefrontConsole.ico");
const postjectCli = path.join(root, "node_modules", "postject", "dist", "cli.js");
const packageVersion = JSON.parse(
  fs.readFileSync(path.join(root, "package.json"), "utf8"),
).version;

function run(command, args, options = {}) {
  execFileSync(command, args, { cwd: root, stdio: "inherit", ...options });
}

function collectAssets(dir, prefix = "", out = {}) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const absolute = path.join(dir, entry.name);
    const key = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      collectAssets(absolute, key, out);
    } else if (entry.isFile()) {
      out[key] = absolute;
    }
  }
  return out;
}

function writeReleaseReadme() {
  const text = `Storefront Console
=================

1. Copy .env.example to .env and fill in your eBay application keys.
   The file must sit in this same folder as ${exeName}.
2. Double-click ${exeName}.
3. Your browser opens automatically. Keep the console window open while you
   use the app; closing it stops the local server.

If startup fails, the window stays open and shows the error. The same details
are written to storefront-console.log next to the executable. If the app says
the port is already in use, close the other copy or program, or set PORT in
.env to a free number such as 5180.

Where things live
-----------------
- .env                    eBay keys and server settings
- data\\app.db             your accounts, listings, drafts and history
- data\\.secret            encryption key for stored eBay tokens
- storefront-console.log  startup and crash details if the app will not start

Back up the whole data folder together. If you move to another computer,
copy data\\.secret as well or the saved account tokens cannot be decrypted.

eBay sign-in
------------
eBay requires an HTTPS callback URL registered against your RuName. The app can
start a temporary tunnel for this:

1. Open the Accounts page and click "Start tunnel".
2. Copy the "RuName Auth Accepted URL" it shows into your RuName in the eBay
   Developer Portal.
3. Click "Connect account", finish signing in, then stop the tunnel.

The tunnel address changes each time it is started. It only serves the eBay
OAuth callback while it is running.

Windows may show "Windows protected your PC" the first time because this
executable is not code-signed. Choose "More info" then "Run anyway".
`;
  fs.writeFileSync(path.join(releaseDir, "README.txt"), text, "utf8");
}

fs.rmSync(buildDir, { recursive: true, force: true });
fs.mkdirSync(buildDir, { recursive: true });
fs.rmSync(releaseDir, { recursive: true, force: true });
fs.mkdirSync(releaseDir, { recursive: true });

console.log("[standalone] building client...");
run(process.execPath, [path.join(root, "node_modules", "vite", "bin", "vite.js"), "build"]);

console.log("[standalone] bundling server...");
await build({
  // boot.ts wraps index.ts so startup failures are logged and the console
  // window stays open when the executable was double-clicked.
  entryPoints: [path.join(root, "src", "server", "boot.ts")],
  outfile: serverBundle,
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  sourcemap: false,
  logLevel: "warning",
  // Native/built-in modules are always external, but list them for clarity.
  external: ["node:sqlite", "node:sea"],
});

console.log("[standalone] embedding client assets...");
const assets = collectAssets(distDir);
if (!assets["index.html"]) {
  throw new Error("dist/index.html is missing; the client build did not produce a UI");
}

// The in-app sign-in tunnel needs cloudflared on the user's machine. Download
// it at build time and embed it so the release stays a single executable.
console.log("[standalone] embedding the tunnel helper...");
const cloudflared = await ensureCloudflared();
if (isWindows && !cloudflared) {
  throw new Error("cloudflared could not be prepared; the sign-in tunnel would be unavailable");
}
if (cloudflared) {
  assets["tools/cloudflared.exe"] = cloudflared;
}

const seaConfig = {
  main: serverBundle,
  output: seaBlob,
  disableExperimentalSEAWarning: true,
  useSnapshot: false,
  useCodeCache: false,
  assets,
};
fs.writeFileSync(seaConfigPath, JSON.stringify(seaConfig, null, 2));

run(process.execPath, ["--experimental-sea-config", seaConfigPath]);

console.log("[standalone] copying node runtime...");
fs.copyFileSync(process.execPath, exePath);

if (isWindows) {
  if (!fs.existsSync(iconPath)) {
    throw new Error("assets/StorefrontConsole.ico is missing; run `npm run icons` first");
  }

  // Set the icon and version before postject appends the SEA blob. Doing it
  // afterwards risks rewriting the PE overlay that holds the application.
  console.log("[standalone] applying the application icon...");
  const winVersion = packageVersion.split(".").length >= 4
    ? packageVersion
    : `${packageVersion}.0`;

  await rcedit(exePath, {
    icon: iconPath,
    "file-version": winVersion,
    "product-version": winVersion,
    "version-string": {
      CompanyName: "Storefront Console",
      FileDescription: "Storefront Console",
      InternalName: "StorefrontConsole",
      OriginalFilename: "StorefrontConsole.exe",
      ProductName: "Storefront Console",
    },
  });
}

console.log("[standalone] injecting application blob...");
const postjectArgs = [
  postjectCli,
  exePath,
  "NODE_SEA_BLOB",
  seaBlob,
  "--sentinel-fuse",
  "NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2",
];
if (process.platform === "darwin") {
  postjectArgs.push("--macho-segment-name", "NODE_SEA");
}
run(process.execPath, postjectArgs);

if (process.platform !== "win32") {
  fs.chmodSync(exePath, 0o755);
}

const envExample = path.join(root, ".env.example");
if (fs.existsSync(envExample)) {
  fs.copyFileSync(envExample, path.join(releaseDir, ".env.example"));
}
writeReleaseReadme();

const sizeMb = (fs.statSync(exePath).size / (1024 * 1024)).toFixed(1);
console.log("");
console.log(`[standalone] done: ${path.relative(root, exePath)} (${sizeMb} MB)`);
console.log("[standalone] give the release folder to the user, with .env filled in.");
