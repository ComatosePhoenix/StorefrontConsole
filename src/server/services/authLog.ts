import { all, run } from "../db.ts";
import { randomId } from "../crypto.ts";
import type { AuthEvent } from "../../shared/types.ts";

interface AuthEventRow {
  id: string;
  kind: string;
  message: string;
  detail: string | null;
  created_at: number;
}

/**
 * Records every step of the OAuth round trip. When a connection fails the user
 * cannot read the server console, so the app shows these events instead.
 */
export function logAuthEvent(kind: string, message: string, detail?: unknown): void {
  let serialized: string | null = null;
  if (detail !== undefined) {
    try {
      serialized = typeof detail === "string" ? detail : JSON.stringify(detail);
    } catch {
      serialized = String(detail);
    }
  }

  run(
    "INSERT INTO auth_events (id, kind, message, detail, created_at) VALUES (?, ?, ?, ?, ?)",
    randomId("evt_"),
    kind,
    message,
    serialized,
    Date.now(),
  );

  // Keep the table small; it is a debugging aid, not an audit trail.
  run(
    "DELETE FROM auth_events WHERE id NOT IN (SELECT id FROM auth_events ORDER BY created_at DESC LIMIT 200)",
  );

  console.log(`[auth] ${kind}: ${message}${serialized ? ` - ${serialized}` : ""}`);
}

export function listAuthEvents(limit = 40): AuthEvent[] {
  return all<AuthEventRow>(
    "SELECT * FROM auth_events ORDER BY created_at DESC LIMIT ?",
    limit,
  ).map((row) => ({
    id: row.id,
    kind: row.kind,
    message: row.message,
    detail: row.detail,
    createdAt: row.created_at,
  }));
}

export function clearAuthEvents(): void {
  run("DELETE FROM auth_events");
}
