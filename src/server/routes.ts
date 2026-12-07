import { Router, type Request, type Response, type NextFunction } from "express";
import { z } from "zod";
import { env, effectiveScopes, isEbayConfigured } from "./env.ts";
import {
  completeConnection,
  connectUrl,
  deleteAccount,
  fetchPolicies,
  listAccounts,
  updateAccount,
  verifyAccountToken,
} from "./services/accounts.ts";
import {
  clearAuthEvents,
  listAuthEvents,
  logAuthEvent,
} from "./services/authLog.ts";
import {
  getListingDetail,
  listListingsPage,
  syncAccount,
} from "./services/listings.ts";
import {
  createDraft,
  duplicateAsDraft,
  publishDraft,
  updateDraft,
} from "./services/drafts.ts";
import {
  activateListing,
  deactivateListing,
  removeListing,
} from "./services/lifecycle.ts";
import { getTransfer, listTransfersPage, runTransfer, bulkTransfer } from "./services/transfer.ts";
import { reviseListing } from "./services/revise.ts";
import {
  currentPublicBaseUrl,
  getTunnelStatus,
  startTunnel,
  stopTunnel,
} from "./services/tunnel.ts";
import { consumeOAuthState, peekOAuthState } from "./ebay/oauth.ts";
import { httpError } from "./http.ts";
import type {
  AppConfig,
  BulkTransferRequest,
  SyncResult,
  TransferRequest,
} from "../shared/types.ts";

export const api = Router();

type Handler = (req: Request, res: Response, next: NextFunction) => Promise<unknown>;

const wrap = (handler: Handler) => (req: Request, res: Response, next: NextFunction) => {
  handler(req, res, next).catch(next);
};

api.get("/health", (_req, res) => {
  res.json({ ok: true, now: new Date().toISOString() });
});

api.get("/config", (_req, res) => {
  const config: AppConfig = {
    environment: env.environment,
    configured: isEbayConfigured(),
    clientId: env.clientId ? env.clientId : null,
    ruName: env.ruName || null,
    scopes: effectiveScopes(),
    publicBaseUrl: currentPublicBaseUrl(),
    appUrl: env.appUrl,
  };
  res.json(config);
});

api.get("/tunnel", (_req, res) => {
  res.json(getTunnelStatus());
});

api.post(
  "/tunnel/start",
  wrap(async (_req, res) => {
    res.json(startTunnel());
  }),
);

api.post(
  "/tunnel/stop",
  wrap(async (_req, res) => {
    res.json(await stopTunnel());
  }),
);

api.get("/accounts", (_req, res) => {
  res.json(listAccounts());
});

api.post("/accounts/connect", (req, res) => {
  const origin = req.get("origin") ?? req.get("referer") ?? null;
  res.json({ url: connectUrl(origin) });
});

/** Builds the post-auth URL on the app origin, dropping any stale query params. */
function redirectAfterAuth(
  res: Response,
  origin: string | null,
  params: Record<string, string>,
): void {
  const url = new URL(origin ?? env.appUrl);
  url.pathname = "/";
  url.search = "";
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }
  res.redirect(url.toString());
}

api.get(
  "/auth/callback",
  wrap(async (req, res) => {
    const code = typeof req.query.code === "string" ? req.query.code : "";
    const state = typeof req.query.state === "string" ? req.query.state : "";
    const error = typeof req.query.error === "string" ? req.query.error : "";
    const errorDescription =
      typeof req.query.error_description === "string" ? req.query.error_description : "";

    const pending = peekOAuthState(state);
    const origin = pending.origin;

    logAuthEvent("callback", "Callback received", {
      hasCode: Boolean(code),
      hasState: Boolean(state),
      error: error || null,
      origin,
    });

    if (error || !code) {
      const message =
        errorDescription || error || "eBay did not return an authorization code.";
      // Burn the state so it cannot be replayed.
      consumeOAuthState(state);
      logAuthEvent("error", "Authorization was not completed", { error, errorDescription });
      redirectAfterAuth(res, origin, { authError: message });
      return;
    }

    try {
      const result = await completeConnection(code, state);
      const params: Record<string, string> = { connected: result.accountId };
      if (result.warning) params.authWarning = result.warning;
      redirectAfterAuth(res, result.origin ?? origin, params);
    } catch (err) {
      logAuthEvent("error", "Connection failed", (err as Error).message);
      redirectAfterAuth(res, origin, { authError: (err as Error).message });
    }
  }),
);

api.get("/auth/events", (_req, res) => {
  res.json(listAuthEvents());
});

api.delete("/auth/events", (_req, res) => {
  clearAuthEvents();
  res.json({ ok: true });
});

const accountPatchSchema = z.object({
  businessPoliciesEnabled: z.boolean().optional(),
  defaults: z
    .object({
      fulfillmentPolicyId: z.string().optional(),
      paymentPolicyId: z.string().optional(),
      returnPolicyId: z.string().optional(),
    })
    .optional(),
});

api.patch("/accounts/:id", (req, res) => {
  const body = accountPatchSchema.parse(req.body);
  res.json(updateAccount(req.params.id as string, body));
});

api.delete("/accounts/:id", (req, res) => {
  deleteAccount(req.params.id as string);
  res.json({ ok: true });
});

api.get(
  "/accounts/:id/token",
  wrap(async (req, res) => {
    res.json(await verifyAccountToken(req.params.id as string));
  }),
);

api.post(
  "/accounts/sync-all",
  wrap(async (_req, res) => {
    const accounts = listAccounts();
    const results: SyncResult[] = [];
    for (const account of accounts) {
      try {
        results.push(await syncAccount(account.id));
      } catch (err) {
        results.push({
          accountId: account.id,
          fetched: 0,
          stored: 0,
          failed: [{ itemId: "*", message: (err as Error).message }],
        });
      }
    }
    res.json(results);
  }),
);

api.post(
  "/accounts/:id/sync",
  wrap(async (req, res) => {
    res.json(await syncAccount(req.params.id as string));
  }),
);

api.post(
  "/accounts/:id/policies",
  wrap(async (req, res) => {
    res.json(await fetchPolicies(req.params.id as string));
  }),
);

api.get("/listings", (req, res) => {
  const accountId = typeof req.query.accountId === "string" ? req.query.accountId : undefined;
  const q = typeof req.query.q === "string" ? req.query.q : undefined;
  const rawStatus = req.query.status;
  const status =
    rawStatus === "active" || rawStatus === "ended" || rawStatus === "draft"
      ? rawStatus
      : undefined;
  const rawSort = req.query.sort;
  const sort =
    rawSort === "price" ||
    rawSort === "title" ||
    rawSort === "sku" ||
    rawSort === "quantity" ||
    rawSort === "status" ||
    rawSort === "account" ||
    rawSort === "updated"
      ? rawSort
      : undefined;
  const rawDirection = req.query.direction;
  const direction =
    rawDirection === "asc" || rawDirection === "desc" ? rawDirection : undefined;
  const page = Number.parseInt(String(req.query.page ?? ""), 10);
  const pageSize = Number.parseInt(String(req.query.pageSize ?? ""), 10);

  res.json(
    listListingsPage({
      accountId,
      query: q,
      status,
      sort,
      direction,
      page: Number.isFinite(page) ? page : undefined,
      pageSize: Number.isFinite(pageSize) ? pageSize : undefined,
    }),
  );
});

api.get("/listings/:id", (req, res) => {
  res.json(getListingDetail(req.params.id as string));
});

api.post(
  "/listings/:id/deactivate",
  wrap(async (req, res) => {
    res.json(await deactivateListing(req.params.id as string));
  }),
);

api.post(
  "/listings/:id/activate",
  wrap(async (req, res) => {
    res.json(await activateListing(req.params.id as string));
  }),
);

api.delete(
  "/listings/:id",
  wrap(async (req, res) => {
    // End live listings on eBay before dropping them locally unless told not to.
    const endOnEbay = req.query.endOnEbay !== "false";
    res.json(await removeListing(req.params.id as string, endOnEbay));
  }),
);

const overridesSchema = z.object({
  title: z.string().min(1).max(80).optional(),
  description: z.string().max(500_000).optional(),
  price: z.number().positive().optional(),
  quantity: z.number().int().min(1).max(100000).optional(),
  categoryId: z.string().min(1).optional(),
  sku: z.string().max(50).optional(),
  dispatchTimeMax: z.number().int().min(0).max(30).optional(),
  listingDuration: z.string().min(1).optional(),
});

const transferSchema = z.object({
  sourceListingId: z.string().min(1),
  targetAccountId: z.string().min(1),
  overrides: overridesSchema.optional(),
  imageMode: z.enum(["reuse", "rehost"]).optional(),
  endSource: z.boolean().optional(),
});

const bulkTransferSchema = z.object({
  sourceListingIds: z.array(z.string().min(1)).min(1).max(50),
  targetAccountId: z.string().min(1),
  imageMode: z.enum(["reuse", "rehost"]).optional(),
  endSource: z.boolean().optional(),
});

const reviseSchema = z.object({
  overrides: overridesSchema.optional(),
});

const itemSpecificSchema = z.object({
  name: z.string().min(1),
  values: z.array(z.string()).min(1),
});

const draftFieldsSchema = z.object({
  title: z.string().max(80).optional(),
  description: z.string().max(500_000).optional(),
  price: z.number().positive().nullable().optional(),
  quantity: z.number().int().min(1).max(100_000).optional(),
  categoryId: z.string().max(50).nullable().optional(),
  categoryName: z.string().max(200).nullable().optional(),
  sku: z.string().max(50).nullable().optional(),
  conditionId: z.string().max(20).nullable().optional(),
  conditionDescription: z.string().max(1000).nullable().optional(),
  listingDuration: z.string().max(20).nullable().optional(),
  dispatchTimeMax: z.number().int().min(0).max(30).nullable().optional(),
  country: z.string().max(10).nullable().optional(),
  postalCode: z.string().max(20).nullable().optional(),
  location: z.string().max(100).nullable().optional(),
  pictures: z.array(z.string().max(2000)).max(24).optional(),
  itemSpecifics: z.array(itemSpecificSchema).max(60).optional(),
  shippingService: z.string().max(50).nullable().optional(),
  shippingCost: z.number().min(0).max(100000).nullable().optional(),
  returnsAccepted: z.boolean().nullable().optional(),
  returnsWithin: z.string().max(30).nullable().optional(),
  returnShippingPaidBy: z.string().max(20).nullable().optional(),
});

const draftCreateSchema = draftFieldsSchema.extend({
  accountId: z.string().min(1),
});

api.post(
  "/listings/:id/revise",
  wrap(async (req, res) => {
    const body = reviseSchema.parse(req.body);
    res.json(await reviseListing(req.params.id as string, body.overrides ?? {}));
  }),
);

api.post("/listings/drafts", (req, res) => {
  const body = draftCreateSchema.parse(req.body);
  res.json(createDraft(body));
});

api.post("/listings/:id/duplicate", (req, res) => {
  res.json(duplicateAsDraft(req.params.id as string));
});

api.patch("/listings/:id/draft", (req, res) => {
  const body = draftFieldsSchema.parse(req.body);
  res.json(updateDraft(req.params.id as string, body));
});

api.post(
  "/listings/:id/publish",
  wrap(async (req, res) => {
    const body = reviseSchema.parse(req.body ?? {});
    res.json(await publishDraft(req.params.id as string, body.overrides ?? {}));
  }),
);

api.get("/transfers", (req, res) => {
  const page = Number.parseInt(String(req.query.page ?? ""), 10);
  const pageSize = Number.parseInt(String(req.query.pageSize ?? ""), 10);
  const rawSort = req.query.sort;
  const sort = rawSort === "status" ? "status" : rawSort === "when" ? "when" : undefined;
  const rawDirection = req.query.direction;
  const direction =
    rawDirection === "asc" || rawDirection === "desc" ? rawDirection : undefined;

  res.json(
    listTransfersPage({
      page: Number.isFinite(page) ? page : undefined,
      pageSize: Number.isFinite(pageSize) ? pageSize : undefined,
      sort,
      direction,
    }),
  );
});

api.get("/transfers/:id", (req, res) => {
  const transfer = getTransfer(req.params.id as string);
  if (!transfer) throw httpError(404, "Transfer not found");
  res.json(transfer);
});

api.post(
  "/transfers/verify",
  wrap(async (req, res) => {
    const body = transferSchema.parse(req.body) as TransferRequest;
    res.json(await runTransfer(body, "verify"));
  }),
);

api.post(
  "/transfers/create",
  wrap(async (req, res) => {
    const body = transferSchema.parse(req.body) as TransferRequest;
    res.json(await runTransfer(body, "create"));
  }),
);

api.post(
  "/transfers/bulk",
  wrap(async (req, res) => {
    const body = bulkTransferSchema.parse(req.body) as BulkTransferRequest;
    res.json(await bulkTransfer(body));
  }),
);

/**
 * If eBay (or a mistyped RuName) sends the browser to the wrong path under
 * /api/auth, show a page that explains the mismatch instead of a bare 404.
 */
api.use("/auth", (req, res) => {
  const expected = `${currentPublicBaseUrl()}/api/auth/callback`;
  logAuthEvent("error", "Unknown /api/auth path", { path: req.originalUrl, expected });
  res.status(404).type("html").send(`<!doctype html>
<html><head><meta charset="utf-8"><title>Wrong eBay callback URL</title>
<style>body{font-family:system-ui,sans-serif;max-width:640px;margin:60px auto;padding:0 20px;line-height:1.5;color:#1b2733}
code{background:#eef2f7;padding:2px 6px;border-radius:4px}</style></head>
<body>
<h1>The eBay callback path does not match</h1>
<p>eBay sent the browser to <code>${escapeHtml(req.originalUrl)}</code>, but this app only handles
<code>/api/auth/callback</code>.</p>
<p>Fix the RuName's <strong>Auth Accepted URL</strong> so it is exactly:</p>
<p><code>${escapeHtml(expected)}</code></p>
<p>Then start the connection again from the Accounts page.</p>
</body></html>`);
});

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export { };
