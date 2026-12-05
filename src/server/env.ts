import fs from "node:fs";
import path from "node:path";
import type { Environment } from "../shared/types.ts";

function stripTrailing(url: string): string {
  return url.replace(/\/+$/, "");
}

const dataDir = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.join(process.cwd(), "data");

fs.mkdirSync(dataDir, { recursive: true });

const port = Number(process.env.PORT || 5174);

export const env = {
  port,
  appUrl: stripTrailing(process.env.APP_URL || "http://localhost:5173"),
  publicBaseUrl: stripTrailing(process.env.PUBLIC_BASE_URL || `http://localhost:${port}`),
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
