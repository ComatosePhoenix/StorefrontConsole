import fs from "node:fs";
import path from "node:path";
import * as sea from "node:sea";
import type { Environment } from "../shared/types.ts";

function stripTrailing(url: string): string {
  return url.replace(/\/+$/, "");
}

/**
 * Minimal .env reader. The dev/start scripts use Node's --env-file flag, but a
 * packaged executable cannot: it is launched by double-click. Real environment
 * variables always win over the file.
 */
function loadEnvFile(file: string): void {
  let text: string;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch {
    return;
  }

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;

    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (value.length >= 2) {
      const first = value[0];
      const last = value[value.length - 1];
      if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
        value = value.slice(1, -1);
      }
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

export const standalone = sea.isSea();

// Paths are anchored to the executable so a shortcut can start it from any
// working directory and still find the user's .env and data folder.
const appRoot = standalone ? path.dirname(process.execPath) : process.cwd();
const configPath = path.join(appRoot, ".env");

if (standalone) loadEnvFile(configPath);

const dataDir = path.resolve(appRoot, process.env.DATA_DIR || "data");

fs.mkdirSync(dataDir, { recursive: true });

const port = Number(process.env.PORT || 5174);
const localBaseUrl = `http://localhost:${port}`;
// The packaged UI is served by this same process on this port. Use the IPv4
// loopback address explicitly; some browsers try ::1 first for "localhost".
const localUiUrl = `http://127.0.0.1:${port}`;
const devUiUrl = stripTrailing(process.env.APP_URL || "http://localhost:5173");

export const env = {
  port,
  standalone,
  configPath,
  openBrowser: standalone && process.env.OPEN_BROWSER !== "0",
  // In a packaged build APP_URL cannot point at a separately served UI, so it
  // must not override the server's own address (an old .env with the Vite port
  // 5173 used to send the browser to a dead page).
  appUrl: standalone ? localUiUrl : devUiUrl,
  uiUrl: standalone ? localUiUrl : devUiUrl,
  publicBaseUrl: stripTrailing(process.env.PUBLIC_BASE_URL || localBaseUrl),
  environment: (process.env.EBAY_ENVIRONMENT === "production"
    ? "production"
    : "sandbox") as Environment,
  clientId: (process.env.EBAY_CLIENT_ID || "").trim(),
  clientSecret: (process.env.EBAY_CLIENT_SECRET || "").trim(),
  ruName: (process.env.EBAY_RUNAME || "").trim(),
  scopes: (process.env.EBAY_SCOPES || "").trim().split(/\s+/).filter(Boolean),
  dataDir,
  dbPath: path.join(dataDir, "app.db"),
  encryptionKey: (process.env.APP_ENCRYPTION_KEY || "").trim(),
  mediaApiBase: stripTrailing(process.env.EBAY_MEDIA_API_BASE || ""),
};

export const DEFAULT_SCOPES = [
  "https://api.ebay.com/oauth/api_scope",
  "https://api.ebay.com/oauth/api_scope/sell.inventory",
  "https://api.ebay.com/oauth/api_scope/sell.account",
];

export function effectiveScopes(): string[] {
  return env.scopes.length > 0 ? env.scopes : DEFAULT_SCOPES;
}

export function isEbayConfigured(): boolean {
  return Boolean(env.clientId && env.clientSecret && env.ruName);
}
