import express, { type NextFunction, type Request, type Response } from "express";
import { spawn } from "node:child_process";
import { env, effectiveScopes, isEbayConfigured } from "./env.ts";
import { installStatic } from "./static.ts";
import { api } from "./routes.ts";
import { AppError } from "./http.ts";
import { fatal, holdOpen, logLine } from "./fatal.ts";
import { logAuthEvent } from "./services/authLog.ts";
import { currentPublicBaseUrl, isTunnelHost } from "./services/tunnel.ts";
import "./db.ts";

function openBrowser(url: string): void {
  try {
    if (process.platform === "win32") {
      spawn("cmd.exe", ["/c", "start", "", url], {
        detached: true,
        stdio: "ignore",
        windowsHide: true,
      }).unref();
      return;
    }
    const command = process.platform === "darwin" ? "open" : "xdg-open";
    spawn(command, [url], { detached: true, stdio: "ignore" }).unref();
  } catch {
    // Opening the browser is a convenience; the printed URL is the fallback.
  }
}

async function existingServerIsHealthy(): Promise<boolean> {
  try {
    const base = `http://127.0.0.1:${env.port}`;
    const health = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(2000) });
    if (!health.ok) return false;

    // Only call it "already running" when the UI is actually served too. A
    // bare dev API on this port would otherwise send the browser to a 404.
    const ui = await fetch(`${base}/`, { signal: AbortSignal.timeout(2000) });
    const type = ui.headers.get("content-type") ?? "";
    await ui.text();
    return ui.ok && type.includes("text/html");
  } catch {
    return false;
  }
}

async function handlePortInUse(): Promise<void> {
  if (await existingServerIsHealthy()) {
    console.error("");
    console.error(`  Storefront Console is already running at ${env.uiUrl}`);
    console.error("  Opening it in your browser. You can close this window.");
    console.error("");
    logLine("info", `port ${env.port} already serves /api/health; opening ${env.uiUrl}`);
    if (env.openBrowser) openBrowser(env.uiUrl);
    if (env.standalone) holdOpen();
    process.exit(0);
  }

  fatal(
    `Port ${env.port} is already in use by another program.\n` +
      `Close whatever is using port ${env.port}, or set PORT in ${env.configPath} to a free port.`,
  );
  process.exitCode = 1;
}

const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "4mb" }));

/**
 * The Quick Tunnel exposes this machine to the internet, so treat it as a
 * narrow OAuth channel: only the callback (and the redirect that handles a
 * misconfigured RuName) is reachable. The rest of the UI and API stay local.
 */
app.use((req, res, next) => {
  if (!isTunnelHost(req.headers.host)) {
    next();
    return;
  }

  const carriesOAuth =
    typeof req.query.state === "string" &&
    (typeof req.query.code === "string" || typeof req.query.error === "string");

  if (req.method === "GET" && (req.path === "/api/auth/callback" || carriesOAuth)) {
    next();
    return;
  }

  res
    .status(403)
    .type("text/plain")
    .send("This temporary sign-in tunnel only serves the eBay OAuth callback.");
});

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
    expected: `${currentPublicBaseUrl()}/api/auth/callback`,
  });

  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(req.query)) {
    if (typeof value === "string") params.set(key, value);
  }
  res.redirect(302, `/api/auth/callback?${params.toString()}`);
});

app.use("/api", api);

installStatic(app);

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

const server = app.listen(env.port, "127.0.0.1");
let startupFailed = false;

server.on("listening", () => {
  // On Windows a busy port can briefly emit "listening" before EADDRINUSE.
  // Wait a moment so the banner and browser only appear for a server that
  // actually stayed up.
  setTimeout(() => {
    if (startupFailed || !server.listening) return;

    console.log("");
    console.log("  Storefront Console");
    console.log("  ------------------");
    console.log(`  API      http://127.0.0.1:${env.port}`);
    console.log(`  UI       ${env.uiUrl}`);
    console.log(`  Env      ${env.environment}`);
    console.log(`  Keys     ${isEbayConfigured() ? "configured" : "NOT configured (edit .env)"}`);
    console.log(`  Config   ${env.configPath}`);
    console.log(`  Data     ${env.dataDir}`);
    console.log(`  Callback ${currentPublicBaseUrl()}/api/auth/callback`);
    console.log(`  Scopes   ${effectiveScopes().join(" ")}`);
    console.log("");
    if (env.standalone) {
      console.log("  Keep this window open while using the app. Press Ctrl+C to quit.");
      console.log("");
      logLine("start", `listening on 127.0.0.1:${env.port}; ui ${env.uiUrl}`);
      if (env.openBrowser) openBrowser(env.uiUrl);
    }
  }, 200);
});

server.on("error", (err: NodeJS.ErrnoException) => {
  startupFailed = true;
  if (err.code === "EADDRINUSE") {
    void handlePortInUse().catch((cause: unknown) => {
      fatal(
        `Port ${env.port} is already in use and the existing server could not be checked.`,
        cause,
      );
      process.exitCode = 1;
    });
    return;
  }

  fatal(`The local server could not start on port ${env.port}.`, err);
  process.exitCode = 1;
});

// A bulk move can run for several minutes because it creates and ends each
// listing one at a time. Keep Node from aborting that long-running request.
server.requestTimeout = 15 * 60_000;
