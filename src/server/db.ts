import { DatabaseSync } from "node:sqlite";
import { env } from "./env.ts";

export const db = new DatabaseSync(env.dbPath);

db.exec("PRAGMA journal_mode = WAL;");
db.exec("PRAGMA foreign_keys = ON;");

db.exec(`
  CREATE TABLE IF NOT EXISTS accounts (
    id TEXT PRIMARY KEY,
    environment TEXT NOT NULL,
    ebay_user_id TEXT,
    username TEXT,
    marketplace_id TEXT NOT NULL DEFAULT 'EBAY_US',
    site_id INTEGER NOT NULL DEFAULT 0,
    access_token TEXT,
    refresh_token TEXT,
    access_token_expires_at INTEGER,
    refresh_token_expires_at INTEGER,
    scopes TEXT,
    business_policies_enabled INTEGER NOT NULL DEFAULT 0,
    policies_json TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_accounts_user
    ON accounts(environment, ebay_user_id);

  CREATE TABLE IF NOT EXISTS oauth_states (
    state TEXT PRIMARY KEY,
    origin TEXT,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS auth_events (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    message TEXT NOT NULL,
    detail TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_auth_events_created ON auth_events(created_at DESC);

  CREATE TABLE IF NOT EXISTS listings (
    id TEXT PRIMARY KEY,
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    ebay_item_id TEXT,
    sku TEXT,
    title TEXT NOT NULL DEFAULT '',
    subtitle TEXT,
    description TEXT NOT NULL DEFAULT '',
    price REAL,
    currency TEXT,
    quantity INTEGER NOT NULL DEFAULT 1,
    quantity_sold INTEGER NOT NULL DEFAULT 0,
    category_id TEXT,
    category_name TEXT,
    condition_id TEXT,
    condition_description TEXT,
    listing_type TEXT,
    listing_duration TEXT,
    country TEXT,
    postal_code TEXT,
    location TEXT,
    dispatch_time_max INTEGER,
    item_specifics_json TEXT NOT NULL DEFAULT '[]',
    pictures_json TEXT NOT NULL DEFAULT '[]',
    shipping_json TEXT,
    return_policy_json TEXT,
    raw_item_json TEXT,
    raw_xml TEXT,
    status TEXT NOT NULL DEFAULT 'active',
    source_transfer_id TEXT,
    last_synced_at INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_listings_item
    ON listings(account_id, ebay_item_id);
  CREATE INDEX IF NOT EXISTS idx_listings_account ON listings(account_id);
  CREATE INDEX IF NOT EXISTS idx_listings_updated ON listings(updated_at DESC);
  CREATE INDEX IF NOT EXISTS idx_listings_price ON listings(price);
  CREATE INDEX IF NOT EXISTS idx_listings_account_status_price
    ON listings(account_id, status, price);

  CREATE TABLE IF NOT EXISTS transfers (
    id TEXT PRIMARY KEY,
    source_listing_id TEXT NOT NULL,
    source_account_id TEXT NOT NULL,
    target_account_id TEXT NOT NULL,
    status TEXT NOT NULL,
    new_item_id TEXT,
    error TEXT,
    warnings_json TEXT NOT NULL DEFAULT '[]',
    request_xml TEXT,
    response_xml TEXT,
    created_at INTEGER NOT NULL,
    finished_at INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_transfers_created ON transfers(created_at DESC);

  CREATE TABLE IF NOT EXISTS revisions (
    id TEXT PRIMARY KEY,
    listing_id TEXT NOT NULL,
    account_id TEXT NOT NULL,
    status TEXT NOT NULL,
    error TEXT,
    warnings_json TEXT NOT NULL DEFAULT '[]',
    request_xml TEXT,
    response_xml TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_revisions_listing ON revisions(listing_id);
`);

/** Adds a column to an existing database created before the column existed. */
function ensureColumn(table: string, column: string, definition: string): void {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all() as unknown as { name: string }[];
  if (!columns.some((entry) => entry.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition};`);
  }
}

ensureColumn("oauth_states", "origin", "TEXT");

export function all<T>(sql: string, ...params: unknown[]): T[] {
  return db.prepare(sql).all(...(params as never[])) as unknown as T[];
}

export function get<T>(sql: string, ...params: unknown[]): T | undefined {
  return db.prepare(sql).get(...(params as never[])) as unknown as T | undefined;
}

export function run(sql: string, ...params: unknown[]): void {
  db.prepare(sql).run(...(params as never[]));
}

export function transaction(fn: () => void): void {
  db.exec("BEGIN");
  try {
    fn();
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}
