import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import * as sea from "node:sea";

/**
 * Where a packaged build keeps its crash log. In development the process
 * writes to the project folder; the executable writes beside itself, next to
 * data/ and .env, which is where a user can actually find it.
 */
export function logPath(): string {
  const root = sea.isSea() ? path.dirname(process.execPath) : process.cwd();
  return path.join(root, "storefront-console.log");
}

export function logLine(kind: string, message: string): void {
  const line = `${new Date().toISOString()} [${kind}] ${message}\n`;
  try {
    fs.appendFileSync(logPath(), line, "utf8");
  } catch {
    // Logging must never be the reason the app fails.
  }
}

/**
 * Double-clicked console apps close as soon as the process exits, which hides
 * the exact error. Pause only when a real console is attached so scripted and
 * headless launches still terminate normally.
 */
export function holdOpen(): void {
  if (process.platform !== "win32") return;
  if (!process.stdin.isTTY) return;
  try {
    spawnSync("cmd.exe", ["/c", "pause"], { stdio: "inherit" });
  } catch {
    // If the console cannot pause, the printed error and log file remain.
  }
}

export function fatal(message: string, err?: unknown): void {
  const detail =
    err instanceof Error ? err.stack || err.message : err === undefined ? "" : String(err);

  console.error("");
  console.error("  Storefront Console could not start");
  console.error("  ----------------------------------");
  console.error(`  ${message}`);
  if (detail) console.error(`  ${detail.replace(/\n/g, "\n  ")}`);
  console.error("");
  console.error(`  Log file: ${logPath()}`);
  console.error("");

  logLine("fatal", detail ? `${message}\n${detail}` : message);
  // Only packaged builds are normally launched by double-click. Pausing a
  // developer's terminal after every bind error would be annoying.
  if (sea.isSea()) holdOpen();
}
