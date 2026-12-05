import crypto from "node:crypto";
import { env, effectiveScopes } from "../env.ts";
import { get, run } from "../db.ts";
import { decrypt, encrypt } from "../crypto.ts";
import { httpError } from "../http.ts";
import { authHost, tokenUrl } from "./endpoints.ts";
import type { AccountRow } from "../model.ts";
import type { Environment } from "../../shared/types.ts";

export interface TokenSet {
  accessToken: string;
  accessTokenExpiresAt: number;
  refreshToken: string | null;
  refreshTokenExpiresAt: number | null;
  scopes: string | null;
}

interface RawTokenResponse {
  access_token?: string;
  expires_in?: number;
  refresh_token?: string;
  refresh_token_expires_in?: number;
  scope?: string;
  error?: string;
  error_description?: string;
}

function basicAuth(): string {
  return Buffer.from(`${env.clientId}:${env.clientSecret}`, "utf8").toString("base64");
}

async function requestToken(environment: Environment, body: URLSearchParams): Promise<TokenSet> {
  const res = await fetch(tokenUrl(environment), {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Authorization: `Basic ${basicAuth()}`,
    },
    body: body.toString(),
  });

  const text = await res.text();
  let json: RawTokenResponse;
  try {
    json = JSON.parse(text) as RawTokenResponse;
  } catch {
    throw new Error(`eBay token endpoint returned ${res.status}: ${text.slice(0, 300)}`);
  }

  if (!res.ok || !json.access_token) {
    const detail = json.error_description || json.error || text.slice(0, 300);
    throw new Error(`eBay token request failed (${res.status}): ${detail}`);
  }

  const now = Date.now();
  return {
    accessToken: json.access_token,
    accessTokenExpiresAt: now + (json.expires_in ?? 7200) * 1000,
    refreshToken: json.refresh_token ?? null,
    refreshTokenExpiresAt: json.refresh_token_expires_in
      ? now + json.refresh_token_expires_in * 1000
      : null,
    scopes: json.scope ?? null,
  };
}

export function createOAuthState(origin: string | null = null): string {
  const state = crypto.randomBytes(24).toString("base64url");
  const now = Date.now();
  run("DELETE FROM oauth_states WHERE expires_at < ?", now);
  run(
    "INSERT INTO oauth_states (state, origin, created_at, expires_at) VALUES (?, ?, ?, ?)",
    state,
    origin,
    now,
    now + 15 * 60_000,
  );
  return state;
}

export function consumeOAuthState(state: string): { ok: boolean; origin: string | null } {
  const row = get<{ state: string; origin: string | null; expires_at: number }>(
    "SELECT state, origin, expires_at FROM oauth_states WHERE state = ?",
    state,
  );
  if (!row) return { ok: false, origin: null };
  run("DELETE FROM oauth_states WHERE state = ?", state);
  return { ok: row.expires_at > Date.now(), origin: row.origin };
}

/** Reads the state without burning it, so a failed callback can still redirect home. */
export function peekOAuthState(state: string): {
  exists: boolean;
  expired: boolean;
  origin: string | null;
} {
  if (!state) return { exists: false, expired: false, origin: null };
  const row = get<{ origin: string | null; expires_at: number }>(
    "SELECT origin, expires_at FROM oauth_states WHERE state = ?",
    state,
  );
  if (!row) return { exists: false, expired: false, origin: null };
  return { exists: true, expired: row.expires_at <= Date.now(), origin: row.origin };
}

/** Accepts only a bare http(s) origin, never a path or a javascript: URL. */
export function sanitizeOrigin(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.origin;
  } catch {
    return null;
  }
}

export function buildAuthorizeUrl(state: string): string {
  const params = new URLSearchParams({
    client_id: env.clientId,
    response_type: "code",
    redirect_uri: env.ruName,
    scope: effectiveScopes().join(" "),
    state,
  });
  return `${authHost(env.environment)}/oauth2/authorize?${params.toString()}`;
}

export async function exchangeCode(code: string): Promise<TokenSet> {
  return requestToken(
    env.environment,
    new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: env.ruName,
    }),
  );
}

export async function refreshAccessToken(
  environment: Environment,
  refreshToken: string,
): Promise<TokenSet> {
  return requestToken(
    environment,
    new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: refreshToken,
    }),
  );
}

export function saveTokens(accountId: string, tokens: TokenSet): void {
  run(
    `UPDATE accounts SET
       access_token = ?,
       access_token_expires_at = ?,
       refresh_token = COALESCE(?, refresh_token),
       refresh_token_expires_at = COALESCE(?, refresh_token_expires_at),
       scopes = COALESCE(?, scopes),
       updated_at = ?
     WHERE id = ?`,
    encrypt(tokens.accessToken),
    tokens.accessTokenExpiresAt,
    tokens.refreshToken ? encrypt(tokens.refreshToken) : null,
    tokens.refreshTokenExpiresAt,
    tokens.scopes,
    Date.now(),
    accountId,
  );
}

/** Returns a valid access token, refreshing it when it is about to expire. */
export async function ensureAccountToken(account: AccountRow): Promise<string> {
  if (account.environment !== env.environment) {
    throw httpError(
      409,
      `This account was connected in ${account.environment}, but the server is configured for ${env.environment}. ` +
        "Client credentials are environment-specific, so the account must be connected again after changing EBAY_ENVIRONMENT.",
    );
  }

  const now = Date.now();
  if (
    account.access_token &&
    account.access_token_expires_at &&
    account.access_token_expires_at > now + 60_000
  ) {
    return decrypt(account.access_token);
  }

  if (!account.refresh_token) {
    throw httpError(401, "This account has no stored refresh token. Reconnect it.");
  }

  let tokens: TokenSet;
  try {
    tokens = await refreshAccessToken(account.environment, decrypt(account.refresh_token));
  } catch (err) {
    throw httpError(
      401,
      `Could not refresh the eBay token: ${(err as Error).message} Reconnect this account.`,
    );
  }
  saveTokens(account.id, tokens);
  return tokens.accessToken;
}
