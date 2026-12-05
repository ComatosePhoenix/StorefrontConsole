import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { env } from "./env.ts";

let cachedKey: Buffer | null = null;

function key(): Buffer {
  if (cachedKey) return cachedKey;

  if (env.encryptionKey) {
    const buf = Buffer.from(env.encryptionKey, "base64");
    if (buf.length !== 32) {
      throw new Error(
        "APP_ENCRYPTION_KEY must be 32 bytes encoded as base64. Generate one with: " +
          "node -e \"console.log(require('crypto').randomBytes(32).toString('base64'))\"",
      );
    }
    cachedKey = buf;
    return buf;
  }

  const file = path.join(env.dataDir, ".secret");
  if (fs.existsSync(file)) {
    const buf = Buffer.from(fs.readFileSync(file, "utf8").trim(), "base64");
    if (buf.length !== 32) throw new Error(`${file} does not contain a valid 32 byte key`);
    cachedKey = buf;
    return buf;
  }

  const buf = crypto.randomBytes(32);
  fs.writeFileSync(file, buf.toString("base64"), { mode: 0o600 });
  cachedKey = buf;
  return buf;
}

/** AES-256-GCM. Format: v1.<iv b64>.<tag b64>.<cipher b64> */
export function encrypt(plain: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key(), iv);
  const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ["v1", iv.toString("base64"), tag.toString("base64"), enc.toString("base64")].join(".");
}

export function decrypt(payload: string): string {
  const parts = payload.split(".");
  if (parts.length !== 4 || parts[0] !== "v1") {
    throw new Error("Unrecognised encrypted payload format");
  }
  const iv = Buffer.from(parts[1] as string, "base64");
  const tag = Buffer.from(parts[2] as string, "base64");
  const data = Buffer.from(parts[3] as string, "base64");
  const decipher = crypto.createDecipheriv("aes-256-gcm", key(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
}

export function randomId(prefix = ""): string {
  return prefix + crypto.randomUUID();
}

export function mask(value: string | null | undefined): string | null {
  if (!value) return null;
  if (value.length <= 6) return "•••";
  return value.slice(0, 3) + "…" + value.slice(-3);
}
