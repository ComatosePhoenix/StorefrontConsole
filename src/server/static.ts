import fs from "node:fs";
import path from "node:path";
import * as sea from "node:sea";
import express, { type Express, type Response } from "express";

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".map": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".txt": "text/plain; charset=utf-8",
};

function contentType(key: string): string {
  return CONTENT_TYPES[path.posix.extname(key).toLowerCase()] ?? "application/octet-stream";
}

function sendAsset(res: Response, key: string, method: string): void {
  const data = Buffer.from(sea.getRawAsset(key) as ArrayBuffer);
  res.status(200);
  res.setHeader("Content-Type", contentType(key));
  res.setHeader("Content-Length", String(data.length));
  res.setHeader(
    "Cache-Control",
    key.startsWith("assets/") ? "public, max-age=31536000, immutable" : "no-cache",
  );
  if (method === "HEAD") {
    res.end();
    return;
  }
  res.end(data);
}

/**
 * Serve the built React app. In development it comes from dist/ on disk. In a
 * packaged single executable the files are embedded as Node SEA assets and read
 * from the binary, so no external folder is required.
 */
export function installStatic(app: Express): void {
  if (!sea.isSea()) {
    const distDir = path.join(process.cwd(), "dist");
    if (!fs.existsSync(distDir)) return;

    app.use(express.static(distDir, { index: false }));
    app.use((req, res, next) => {
      if (req.method === "GET" && !req.path.startsWith("/api")) {
        res.sendFile(path.join(distDir, "index.html"));
        return;
      }
      next();
    });
    return;
  }

  const keys = new Set(sea.getAssetKeys());
  if (!keys.has("index.html")) {
    console.warn("[server] packaged build has no index.html asset; UI will not load");
  }

  app.use((req, res, next) => {
    if (req.method !== "GET" && req.method !== "HEAD") {
      next();
      return;
    }
    if (req.path.startsWith("/api")) {
      next();
      return;
    }

    let key: string;
    try {
      key = decodeURIComponent(req.path).replace(/^\/+/, "");
    } catch {
      next();
      return;
    }

    if (key && keys.has(key)) {
      sendAsset(res, key, req.method);
      return;
    }

    // Client-side routing: extensionless paths load the SPA shell.
    if (!path.posix.extname(key) && keys.has("index.html")) {
      sendAsset(res, "index.html", req.method);
      return;
    }

    next();
  });
}
