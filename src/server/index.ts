import express, { type NextFunction, type Request, type Response } from "express";
import fs from "node:fs";
import path from "node:path";
import { env, effectiveScopes, isEbayConfigured } from "./env.ts";
import { api } from "./routes.ts";
import { AppError } from "./http.ts";
import { logAuthEvent } from "./services/authLog.ts";
import "./db.ts";

const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "4mb" }));

/**
 * eBay redirects to the RuName's "Auth Accepted URL". If that URL points at the
 * wrong path on this host (for example the bare tunnel root instead of
 * /api/auth/callback), forward the OAuth params so the connection still
 * completes and the mismatch is recorded in diagnostics.
 */
app.use((req, res, next) => {
  if (req.method !== "GET" || req.path === "/api/auth/callback") {
    next();
    return;
  }

  const state = typeof req.query.state === "string" ? req.query.state : "";
  const code = typeof req.query.code === "string" ? req.query.code : "";
  const error = typeof req.query.error === "string" ? req.query.error : "";
  if (!state || (!code && !error)) {
    next();
    return;
  }

  logAuthEvent("warn", "OAuth response arrived at an unexpected path", {
    path: req.path,
    expected: `${env.publicBaseUrl}/api/auth/callback`,
  });

  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(req.query)) {
    if (typeof value === "string") params.set(key, value);
  }
  res.redirect(302, `/api/auth/callback?${params.toString()}`);
});

app.use("/api", api);

const distDir = path.join(process.cwd(), "dist");
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir, { index: false }));
  app.use((req, res, next) => {
    if (req.method === "GET" && !req.path.startsWith("/api")) {
      res.sendFile(path.join(distDir, "index.html"));
      return;
    }
    next();
  });
}

app.use((req, res) => {
  res.status(404).json({ error: `No route for ${req.method} ${req.path}` });
});

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof AppError) {
    res.status(err.status).json({ error: err.message });
    return;
  }
  if (err instanceof Error && err.name === "ZodError") {
    res.status(400).json({ error: "Invalid request", detail: JSON.parse(err.message) });
    return;
  }
  // body-parser errors (malformed JSON, payload too large) carry an HTTP status.
  const status = (err as { status?: number; statusCode?: number } | null)?.status
    ?? (err as { statusCode?: number } | null)?.statusCode;
  if (typeof status === "number" && status >= 400 && status < 500) {
    res.status(status).json({ error: (err as Error)?.message ?? "Invalid request" });
    return;
  }
  console.error("[server] unhandled error:", err);
  res.status(500).json({ error: (err as Error)?.message ?? "Internal server error" });
});

const server = app.listen(env.port, "127.0.0.1", () => {
  console.log("");
  console.log("  Storefront Console");
  console.log("  ------------------");
  console.log(`  API      http://127.0.0.1:${env.port}`);
  console.log(`  UI       ${env.appUrl}`);
  console.log(`  Env      ${env.environment}`);
  console.log(`  Keys     ${isEbayConfigured() ? "configured" : "NOT configured (edit .env)"}`);
  console.log(`  Callback ${env.publicBaseUrl}/api/auth/callback`);
  console.log(`  Scopes   ${effectiveScopes().join(" ")}`);
  console.log("");
});

// A bulk move can run for several minutes because it creates and ends each
// listing one at a time. Keep Node from aborting that long-running request.
server.requestTimeout = 15 * 60_000;
