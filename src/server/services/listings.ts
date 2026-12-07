import { all, get, run } from "../db.ts";
import {
  rowToDetail,
  rowToSummary,
  type AccountRow,
  type ListingRow,
} from "../model.ts";
import { getAccountRow } from "./accounts.ts";
import { getItem, getMyeBaySellingActive, type ActiveListingRef } from "../ebay/trading.ts";
import { normalizeItem } from "../ebay/mapping.ts";
import { textOf } from "../ebay/xml.ts";
import { httpError } from "../http.ts";
import type {
  ListingDetail,
  ListingPage,
  ListingSortKey,
  ListingStatus,
  SortDirection,
  SyncResult,
} from "../../shared/types.ts";

export function listingId(accountId: string, itemId: string): string {
  return `${accountId}::${itemId}`;
}

function statusFromNode(item: Record<string, unknown>): ListingStatus {
  const sellingStatus = item.SellingStatus as Record<string, unknown> | undefined;
  const raw = textOf(sellingStatus?.ListingStatus) || textOf(item.ListingStatus);
  if (/ended|completed|sold/i.test(raw)) return "ended";
  return "active";
}

async function mapLimit<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    for (;;) {
      const index = cursor++;
      if (index >= items.length) return;
      results[index] = await fn(items[index] as T);
    }
  });
  await Promise.all(workers);
  return results;
}

export function upsertListing(values: Record<string, unknown>): void {
  const columns = Object.keys(values);
  const immutable = new Set(["id", "account_id", "created_at", "source_transfer_id"]);
  const updates = columns
    .filter((column) => !immutable.has(column))
    .map((column) => `${column} = excluded.${column}`)
    .join(", ");

  run(
    `INSERT INTO listings (${columns.join(", ")})
     VALUES (${columns.map(() => "?").join(", ")})
     ON CONFLICT(id) DO UPDATE SET ${updates}`,
    ...columns.map((column) => values[column]),
  );
}

const ENTRIES_PER_PAGE = 200;
/** GetMyeBaySelling silently caps at 25,000 active items. */
const EBAY_ACTIVE_LIMIT = 25_000;
const MAX_SYNC_PAGES = Math.ceil(EBAY_ACTIVE_LIMIT / 25) + 1;
const SYNC_CONCURRENCY = 5;

export async function syncAccount(accountId: string): Promise<SyncResult> {
  const account: AccountRow = getAccountRow(accountId);
  const refs = new Map<string, ActiveListingRef>();

  let page = 1;
  let totalAvailable = 0;
  let truncated = false;

  for (;;) {
    const result = await getMyeBaySellingActive(account, page, ENTRIES_PER_PAGE);
    totalAvailable = Math.max(totalAvailable, result.totalEntries);

    const before = refs.size;
    for (const ref of result.items) {
      if (ref.itemId) refs.set(ref.itemId, ref);
    }

    // Stop when eBay runs out of items, repeats a page (some accounts ignore
    // PageNumber past the cap), or the 25,000-item My eBay Selling limit is hit.
    // Do not infer the last page from a short response: eBay may cap
    // EntriesPerPage below the value we asked for.
    if (result.items.length === 0) break;
    if (refs.size === before) break;
    if (refs.size >= EBAY_ACTIVE_LIMIT) {
      truncated = true;
      break;
    }
    if (page >= MAX_SYNC_PAGES) {
      truncated = true;
      break;
    }
    page += 1;
  }

  totalAvailable = Math.max(totalAvailable, refs.size);
  if (totalAvailable > refs.size) truncated = true;

  const failed: SyncResult["failed"] = [];
  let stored = 0;

  const uniqueRefs = [...refs.values()];
  await mapLimit(uniqueRefs, SYNC_CONCURRENCY, async (ref) => {
    try {
      const { item, xml } = await getItem(account, ref.itemId);
      const normalized = normalizeItem(ref.itemId, item);
      const now = Date.now();
      upsertListing({
        id: listingId(accountId, ref.itemId),
        account_id: accountId,
        ebay_item_id: ref.itemId,
        sku: normalized.sku,
        title: normalized.title,
        subtitle: normalized.subtitle,
        description: normalized.description,
        price: normalized.price,
        currency: normalized.currency,
        quantity: normalized.quantity,
        quantity_sold: normalized.quantity_sold,
        category_id: normalized.category_id,
        category_name: normalized.category_name,
        condition_id: normalized.condition_id,
        condition_description: normalized.condition_description,
        listing_type: normalized.listing_type,
        listing_duration: normalized.listing_duration,
        country: normalized.country,
        postal_code: normalized.postal_code,
        location: normalized.location,
        dispatch_time_max: normalized.dispatch_time_max,
        item_specifics_json: JSON.stringify(normalized.item_specifics),
        pictures_json: JSON.stringify(normalized.pictures),
        shipping_json: normalized.shipping ? JSON.stringify(normalized.shipping) : null,
        return_policy_json: normalized.return_policy
          ? JSON.stringify(normalized.return_policy)
          : null,
        raw_item_json: JSON.stringify(item),
        raw_xml: xml,
        status: statusFromNode(item),
        source_transfer_id: null,
        last_synced_at: now,
        created_at: now,
        updated_at: now,
      });
      stored += 1;
    } catch (err) {
      failed.push({ itemId: ref.itemId, message: (err as Error).message });
    }
  });

  run("UPDATE accounts SET updated_at = ? WHERE id = ?", Date.now(), accountId);

  return {
    accountId,
    fetched: uniqueRefs.length,
    stored,
    failed,
    totalAvailable,
    truncated,
  };
}

const SORT_EXPRESSIONS: Record<ListingSortKey, string> = {
  updated: "l.updated_at",
  price: "l.price",
  title: "l.title COLLATE NOCASE",
  sku: "l.sku COLLATE NOCASE",
  quantity: "l.quantity",
  status: "l.status",
  account: "l.account_id",
};

const NULLABLE_SORT_COLUMNS: Partial<Record<ListingSortKey, string>> = {
  price: "l.price",
  sku: "l.sku",
};

const DEFAULT_PAGE_SIZE = 50;
const MIN_PAGE_SIZE = 10;
const MAX_PAGE_SIZE = 200;

export interface ListListingsOptions {
  accountId?: string;
  query?: string;
  status?: ListingStatus;
  sort?: ListingSortKey;
  direction?: SortDirection;
  page?: number;
  pageSize?: number;
}

export function listListingsPage(options: ListListingsOptions = {}): ListingPage {
  const clauses: string[] = [];
  const params: unknown[] = [];

  if (options.accountId) {
    clauses.push("l.account_id = ?");
    params.push(options.accountId);
  }
  if (options.status) {
    clauses.push("l.status = ?");
    params.push(options.status);
  }
  if (options.query && options.query.trim()) {
    const like = `%${options.query.trim()}%`;
    clauses.push("(l.title LIKE ? OR l.sku LIKE ? OR l.ebay_item_id LIKE ?)");
    params.push(like, like, like);
  }

  const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
  const total =
    get<{ count: number }>(
      `SELECT COUNT(*) AS count FROM listings l ${where}`,
      ...params,
    )?.count ?? 0;

  const pageSize = Math.min(
    MAX_PAGE_SIZE,
    Math.max(MIN_PAGE_SIZE, Math.trunc(options.pageSize ?? DEFAULT_PAGE_SIZE)),
  );
  const pageCount = total === 0 ? 0 : Math.ceil(total / pageSize);
  const page =
    pageCount === 0
      ? 1
      : Math.min(Math.max(1, Math.trunc(options.page ?? 1)), pageCount);

  const sort = options.sort && SORT_EXPRESSIONS[options.sort] ? options.sort : "updated";
  const direction: SortDirection =
    options.direction === "asc"
      ? "asc"
      : options.direction === "desc"
        ? "desc"
        : sort === "updated"
          ? "desc"
          : "asc";
  const dirSql = direction === "asc" ? "ASC" : "DESC";
  const nullColumn = NULLABLE_SORT_COLUMNS[sort];
  // NULL prices and SKUs sort last in both directions so empty values do not
  // bury the real inventory at the top of the table.
  const nulls = nullColumn ? `${nullColumn} IS NULL ASC, ` : "";
  const orderBy = `${nulls}${SORT_EXPRESSIONS[sort]} ${dirSql}, l.updated_at DESC, l.id ASC`;

  const items = all<ListingRow>(
    `SELECT l.* FROM listings l ${where} ORDER BY ${orderBy} LIMIT ? OFFSET ?`,
    ...params,
    pageSize,
    (page - 1) * pageSize,
  ).map(rowToSummary);

  return { items, total, page, pageSize, pageCount };
}

export function getListingRow(id: string): ListingRow {
  const row = get<ListingRow>("SELECT * FROM listings WHERE id = ?", id);
  if (!row) throw httpError(404, "Listing not found");
  return row;
}

export function getListingDetail(id: string): ListingDetail {
  return rowToDetail(getListingRow(id));
}

export function markListingEnded(id: string): void {
  run("UPDATE listings SET status = 'ended', updated_at = ? WHERE id = ?", Date.now(), id);
}

export function deleteListing(id: string): void {
  getListingRow(id);
  run("DELETE FROM listings WHERE id = ?", id);
}

export function countListings(accountId: string): number {
  const row = get<{ count: number }>(
    "SELECT COUNT(*) AS count FROM listings WHERE account_id = ?",
    accountId,
  );
  return row?.count ?? 0;
}
