import { all, get, run } from "../db.ts";
import { rowToAccount, type AccountRow, parsePolicies } from "../model.ts";
import { randomId, encrypt } from "../crypto.ts";
import { env, effectiveScopes, isEbayConfigured } from "../env.ts";
import {
  buildAuthorizeUrl,
  consumeOAuthState,
  createOAuthState,
  ensureAccountToken,
  exchangeCode,
  sanitizeOrigin,
  saveTokens,
  type TokenSet,
} from "../ebay/oauth.ts";
import { getUser } from "../ebay/trading.ts";
import { accountApiBase } from "../ebay/endpoints.ts";
import { httpError } from "../http.ts";
import { currentPublicBaseUrl } from "./tunnel.ts";
import { logAuthEvent } from "./authLog.ts";
import type { Account, AccountPolicies, PolicySummary } from "../../shared/types.ts";

const DEFAULT_MARKETPLACE = "EBAY_US";
const DEFAULT_SITE_ID = 0;

export function listAccounts(): Account[] {
  return all<AccountRow>("SELECT * FROM accounts ORDER BY created_at ASC").map(rowToAccount);
}

export function getAccountRow(id: string): AccountRow {
  const row = get<AccountRow>("SELECT * FROM accounts WHERE id = ?", id);
  if (!row) throw httpError(404, "Account not found");
  return row;
}

export function connectUrl(origin?: string | null): string {
  if (!isEbayConfigured()) {
    logAuthEvent("error", "Connect attempted while eBay credentials are missing");
    throw httpError(
      400,
      "eBay credentials are not configured. Fill in EBAY_CLIENT_ID, EBAY_CLIENT_SECRET and EBAY_RUNAME in .env, then restart the server.",
    );
  }

  const returnTo = sanitizeOrigin(origin);
  const state = createOAuthState(returnTo);
  const url = buildAuthorizeUrl(state);

  logAuthEvent("authorize", "Authorization URL created", {
    ruName: env.ruName,
    environment: env.environment,
    callback: `${currentPublicBaseUrl()}/api/auth/callback`,
    returnTo: returnTo ?? env.appUrl,
    scopes: effectiveScopes(),
  });

  return url;
}

export interface ConnectionResult {
  accountId: string;
  /** Origin to redirect the browser back to after the callback. */
  origin: string | null;
  /** Set when the account is connected but the seller profile could not be read. */
  warning: string | null;
}

/**
 * Finishes the authorization-code flow, stores the tokens and identifies the
 * seller account. Reconnecting the same seller updates the existing row.
 */
export async function completeConnection(
  code: string,
  state: string,
): Promise<ConnectionResult> {
  const consumed = consumeOAuthState(state);
  if (!consumed.ok) {
    logAuthEvent("error", "OAuth state missing or expired", {
      receivedState: state ? `${state.slice(0, 6)}...` : "(empty)",
    });
    throw httpError(400, "OAuth state is missing or expired. Start the connection again.");
  }

  logAuthEvent("callback", "Authorization code received", {
    returnTo: consumed.origin ?? env.appUrl,
  });

  let tokens: TokenSet;
  try {
    tokens = await exchangeCode(code);
  } catch (err) {
    logAuthEvent("error", "Token exchange failed", (err as Error).message);
    throw err;
  }

  logAuthEvent("token", "Token exchange succeeded", {
    scopes: tokens.scopes,
    hasRefreshToken: Boolean(tokens.refreshToken),
  });

  const now = Date.now();
  const id = randomId("acc_");

  run(
    `INSERT INTO accounts (
       id, environment, ebay_user_id, username, marketplace_id, site_id,
       access_token, refresh_token, access_token_expires_at, refresh_token_expires_at,
       scopes, created_at, updated_at
     ) VALUES (?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    env.environment,
    DEFAULT_MARKETPLACE,
    DEFAULT_SITE_ID,
    encrypt(tokens.accessToken),
    tokens.refreshToken ? encrypt(tokens.refreshToken) : null,
    tokens.accessTokenExpiresAt,
    tokens.refreshTokenExpiresAt,
    tokens.scopes,
    now,
    now,
  );

  const tempRow = getAccountRow(id);

  let user: { userId: string | null; email: string | null; feedbackScore: number | null } | null = null;
  let warning: string | null = null;
  try {
    user = await getUser(tempRow);
  } catch (err) {
    // Keep the tokens: the account is authorized even if this read failed.
    warning = `Connected, but reading the seller profile failed: ${(err as Error).message}`;
    logAuthEvent("warn", warning);
  }

  const existing = user?.userId
    ? get<AccountRow>(
        "SELECT * FROM accounts WHERE environment = ? AND ebay_user_id = ? AND id <> ?",
        env.environment,
        user.userId,
        id,
      )
    : undefined;

  if (existing) {
    run("DELETE FROM accounts WHERE id = ?", id);
    saveTokens(existing.id, tokens);
    run(
      "UPDATE accounts SET username = COALESCE(?, username), updated_at = ? WHERE id = ?",
      user?.userId ?? null,
      Date.now(),
      existing.id,
    );
    logAuthEvent("connected", "Reconnected an existing account", {
      accountId: existing.id,
      userId: user?.userId,
    });
    return { accountId: existing.id, origin: consumed.origin, warning };
  }

  run(
    "UPDATE accounts SET ebay_user_id = ?, username = ?, updated_at = ? WHERE id = ?",
    user?.userId ?? null,
    user?.userId ?? user?.email ?? null,
    Date.now(),
    id,
  );

  logAuthEvent("connected", "Account connected", {
    accountId: id,
    userId: user?.userId,
    username: user?.userId ?? user?.email,
  });

  return { accountId: id, origin: consumed.origin, warning };
}

export function deleteAccount(id: string): void {
  getAccountRow(id);
  run("DELETE FROM accounts WHERE id = ?", id);
}

export function updateAccount(
  id: string,
  patch: {
    businessPoliciesEnabled?: boolean;
    defaults?: Partial<NonNullable<AccountPolicies["defaults"]>>;
  },
): Account {
  const row = getAccountRow(id);
  const policies = parsePolicies(row.policies_json) ?? {
    fulfillment: [],
    payment: [],
    return: [],
    defaults: {},
  };

  if (patch.defaults) {
    policies.defaults = { ...policies.defaults, ...patch.defaults };
  }

  const enabled =
    patch.businessPoliciesEnabled === undefined
      ? row.business_policies_enabled
      : patch.businessPoliciesEnabled
        ? 1
        : 0;

  run(
    "UPDATE accounts SET business_policies_enabled = ?, policies_json = ?, updated_at = ? WHERE id = ?",
    enabled,
    JSON.stringify(policies),
    Date.now(),
    id,
  );

  return rowToAccount(getAccountRow(id));
}

async function accountApiGet(account: AccountRow, path: string): Promise<Record<string, unknown>> {
  const token = await ensureAccountToken(account);
  const url = `${accountApiBase(account.environment)}/${path}?marketplace_id=${encodeURIComponent(account.marketplace_id)}`;
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
      "Accept-Language": "en-US",
    },
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`Account API ${path} failed (${res.status}): ${text.slice(0, 400)}`);
  }
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new Error(`Account API ${path} returned non-JSON content`);
  }
}

function mapPolicies(
  value: unknown,
  idKey: string,
): PolicySummary[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((raw) => raw as Record<string, unknown>)
    .map((policy) => ({
      id: String(policy[idKey] ?? ""),
      name: String(policy.name ?? ""),
    }))
    .filter((policy) => policy.id);
}

/** Pulls business policies from the Account API and stores them on the account. */
export async function fetchPolicies(id: string): Promise<AccountPolicies> {
  const account = getAccountRow(id);

  const [fulfillment, payment, returns] = await Promise.all([
    accountApiGet(account, "fulfillment_policy"),
    accountApiGet(account, "payment_policy"),
    accountApiGet(account, "return_policy"),
  ]);

  const existing = parsePolicies(account.policies_json) ?? {
    fulfillment: [],
    payment: [],
    return: [],
    defaults: {},
  };

  const policies: AccountPolicies = {
    fulfillment: mapPolicies(fulfillment.fulfillmentPolicies, "fulfillmentPolicyId"),
    payment: mapPolicies(payment.paymentPolicies, "paymentPolicyId"),
    return: mapPolicies(returns.returnPolicies, "returnPolicyId"),
    defaults: existing.defaults,
  };

  const hasAny =
    policies.fulfillment.length + policies.payment.length + policies.return.length > 0;

  run(
    "UPDATE accounts SET policies_json = ?, business_policies_enabled = ?, updated_at = ? WHERE id = ?",
    JSON.stringify(policies),
    hasAny ? 1 : 0,
    Date.now(),
    id,
  );

  return policies;
}

export async function verifyAccountToken(id: string): Promise<{ ok: boolean; message: string }> {
  const account = getAccountRow(id);
  try {
    await ensureAccountToken(account);
    return { ok: true, message: "Access token is valid." };
  } catch (err) {
    return { ok: false, message: (err as Error).message };
  }
}

