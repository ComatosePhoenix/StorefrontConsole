import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import * as sea from "node:sea";
import { env } from "../env.ts";
import { httpError } from "../http.ts";
import { logLine } from "../fatal.ts";
import type { TunnelStatus } from "../../shared/types.ts";

/**
 * A temporary public HTTPS URL for the eBay OAuth callback.
 *
 * eBay refuses plain http callback URLs, so a local install cannot complete
 * OAuth without a tunnel. The packaged app embeds cloudflared (a single static
 * binary) and starts a Quick Tunnel on demand. Quick Tunnel URLs are random
 * and short-lived, which is fine: the user only needs one while connecting an
 * account, then can stop it again.
 */
const ASSET_KEY = "tools/cloudflared.exe";
const TUNNEL_URL_PATTERN = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i;
const START_TIMEOUT_MS = 45_000;
const MAX_LOG_LINES = 60;

interface ActiveTunnel {
  child: ChildProcess | null;
  state: TunnelStatus["state"];
  url: string | null;
  startedAt: number | null;
  error: string | null;
  log: string[];
  timer: NodeJS.Timeout | null;
}

const tunnel: ActiveTunnel = {
  child: null,
  state: "stopped",
  url: null,
  startedAt: null,
  error: null,
  log: [],
  timer: null,
};

let cachedBinary: string | null = null;
let availableCache: boolean | null = null;

function binaryName(): string {
  return process.platform === "win32" ? "cloudflared.exe" : "cloudflared";
}

function pushLog(line: string): void {
  const trimmed = line.trim();
  if (!trimmed) return;
  tunnel.log.push(trimmed);
  if (tunnel.log.length > MAX_LOG_LINES) {
    tunnel.log.splice(0, tunnel.log.length - MAX_LOG_LINES);
  }
}

function clearTimer(): void {
  if (tunnel.timer) {
    clearTimeout(tunnel.timer);
    tunnel.timer = null;
  }
}

function binaryCandidates(): string[] {
  const exeDir = path.dirname(process.execPath);
  const name = binaryName();
  const candidates = [
    process.env.CLOUDFLARED_PATH,
    path.join(exeDir, name),
    path.join(exeDir, "tools", name),
    path.join(process.cwd(), "vendor", name),
    path.join(process.cwd(), "vendor", "cloudflared-windows-amd64.exe"),
  ];
  return candidates.filter((value): value is string => Boolean(value));
}

function findOnDisk(): string | null {
  for (const candidate of binaryCandidates()) {
    try {
      if (fs.existsSync(candidate)) return candidate;
    } catch {
      // Keep looking; a broken PATH entry must not break the search.
    }
  }

  for (const dir of (process.env.PATH ?? "").split(path.delimiter)) {
    if (!dir) continue;
    const candidate = path.join(dir, binaryName());
    try {
      if (fs.existsSync(candidate)) return candidate;
    } catch {
      // Keep looking.
    }
  }
  return null;
}

function embeddedAssetExists(): boolean {
  if (!sea.isSea()) return false;
  try {
    const keys = (sea as typeof sea & { getAssetKeys?: () => string[] }).getAssetKeys?.();
    if (keys) return keys.includes(ASSET_KEY);
    // Older runtimes lack getAssetKeys; the build always embeds the helper.
    return true;
  } catch {
    return false;
  }
}

/** Cheap check used by the UI; does not unpack the 55 MB helper. */
function isAvailable(): boolean {
  if (cachedBinary || availableCache) return true;
  // Only cache a positive result: a developer may run tunnel:setup while the
  // server is already up, and the next poll should notice the new binary.
  if (findOnDisk() || embeddedAssetExists()) {
    availableCache = true;
    return true;
  }
  return false;
}

/** Unpacks the embedded helper on first use and caches the resulting path. */
function cloudflaredBinary(): string | null {
  if (cachedBinary) return cachedBinary;

  const onDisk = findOnDisk();
  if (onDisk) {
    cachedBinary = onDisk;
    return cachedBinary;
  }

  if (!sea.isSea() || !embeddedAssetExists()) return null;

  try {
    const asset = sea.getRawAsset(ASSET_KEY);
    const bytes = Buffer.from(asset);
    const dir = path.join(env.dataDir, "tools");
    const file = path.join(dir, "cloudflared.exe");

    let currentSize = -1;
    try {
      currentSize = fs.statSync(file).size;
    } catch {
      // Not extracted yet.
    }

    if (currentSize !== bytes.length) {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(file, bytes, { mode: 0o700 });
      logLine("tunnel", `extracted cloudflared to ${file}`);
    }

    cachedBinary = file;
    availableCache = true;
    return cachedBinary;
  } catch (err) {
    logLine(
      "tunnel",
      `could not extract the embedded cloudflared helper: ${(err as Error).message}`,
    );
    return null;
  }
}

function killTree(child: ChildProcess): void {
  if (child.exitCode !== null || child.signalCode !== null) return;
  try {
    child.kill();
  } catch {
    // Fall back to taskkill below.
  }
  if (process.platform === "win32" && child.pid) {
    try {
      spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], {
        windowsHide: true,
        stdio: "ignore",
      });
    } catch {
      // Best effort.
    }
  }
}

function waitForExit(child: ChildProcess, timeoutMs: number): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, timeoutMs);
    child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

export function getTunnelStatus(): TunnelStatus {
  return {
    state: tunnel.state,
    available: isAvailable(),
    url: tunnel.url,
    callbackUrl: tunnel.url ? `${tunnel.url}/api/auth/callback` : null,
    startedAt: tunnel.startedAt,
    error: tunnel.error,
    log: [...tunnel.log],
  };
}

/** True when an incoming request arrived through the active Quick Tunnel. */
export function isTunnelHost(host: string | undefined): boolean {
  if (!host || !tunnel.url) return false;
  try {
    return host.split(":")[0]?.toLowerCase() === new URL(tunnel.url).hostname.toLowerCase();
  } catch {
    return false;
  }
}

/** The public URL used in diagnostics, the UI and the OAuth callback hint. */
export function currentPublicBaseUrl(): string {
  return tunnel.state === "running" && tunnel.url ? tunnel.url : env.publicBaseUrl;
}

export function startTunnel(): TunnelStatus {
  if (tunnel.state === "starting" || tunnel.state === "running") {
    return getTunnelStatus();
  }

  const binary = cloudflaredBinary();
  if (!binary) {
    tunnel.state = "error";
    tunnel.error =
      "The tunnel helper (cloudflared) is missing. The packaged app includes it; " +
      "in development run `npm run tunnel:setup` or set CLOUDFLARED_PATH.";
    logLine("tunnel", tunnel.error);
    throw httpError(400, tunnel.error);
  }

  const target = `http://127.0.0.1:${env.port}`;
  tunnel.state = "starting";
  tunnel.url = null;
  tunnel.startedAt = Date.now();
  tunnel.error = null;
  tunnel.log = [];
  pushLog(`Starting a Cloudflare Quick Tunnel to ${target}`);

  const child = spawn(binary, ["tunnel", "--url", target, "--no-autoupdate"], {
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  tunnel.child = child;

  const onOutput = (chunk: Buffer): void => {
    for (const line of chunk.toString().split(/\r?\n/)) {
      if (!line.trim()) continue;
      pushLog(line);
      const match = line.match(TUNNEL_URL_PATTERN);
      if (match && tunnel.state === "starting") {
        tunnel.state = "running";
        tunnel.url = match[0];
        tunnel.error = null;
        clearTimer();
        logLine("tunnel", `started ${tunnel.url}`);
      }
    }
  };

  child.stdout?.on("data", onOutput);
  child.stderr?.on("data", onOutput);

  child.on("error", (err: Error) => {
    if (tunnel.child !== child) return;
    clearTimer();
    tunnel.state = "error";
    tunnel.error = `cloudflared could not start: ${err.message}`;
    tunnel.url = null;
    tunnel.startedAt = null;
    pushLog(tunnel.error);
    logLine("tunnel", tunnel.error);
  });

  child.on("exit", (code, signal) => {
    if (tunnel.child !== child) return;
    const wasActive = tunnel.state === "starting" || tunnel.state === "running";
    tunnel.child = null;
    clearTimer();
    tunnel.url = null;
    tunnel.startedAt = null;
    if (wasActive) {
      tunnel.state = "error";
      tunnel.error =
        "cloudflared exited unexpectedly" +
        (code !== null ? ` (code ${code})` : "") +
        (signal ? ` (${signal})` : "") +
        ". See the tunnel log.";
      pushLog(tunnel.error);
      logLine("tunnel", tunnel.error);
    }
  });

  tunnel.timer = setTimeout(() => {
    if (tunnel.state !== "starting") return;
    tunnel.state = "error";
    tunnel.error = "Timed out waiting for Cloudflare to publish a tunnel URL.";
    tunnel.url = null;
    tunnel.startedAt = null;
    pushLog(tunnel.error);
    logLine("tunnel", tunnel.error);
    killTree(child);
  }, START_TIMEOUT_MS);
  tunnel.timer.unref?.();

  return getTunnelStatus();
}

export async function stopTunnel(): Promise<TunnelStatus> {
  const child = tunnel.child;
  clearTimer();
  tunnel.state = "stopped";
  tunnel.url = null;
  tunnel.startedAt = null;
  tunnel.error = null;

  if (child) {
    pushLog("Stopping the tunnel...");
    killTree(child);
    await waitForExit(child, 3000);
    if (tunnel.child === child) tunnel.child = null;
    logLine("tunnel", "stopped");
  }

  return getTunnelStatus();
}

// Make sure the helper does not outlive the app if the window is closed.
process.once("exit", () => {
  if (tunnel.child) {
    try {
      tunnel.child.kill();
    } catch {
      // Process is already gone.
    }
  }
});
