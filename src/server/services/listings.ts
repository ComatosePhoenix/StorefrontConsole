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
  ListingStatus,
  ListingSummary,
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

export async function syncAccount(accountId: string, maxPages = 25): Promise<SyncResult> {
  const account: AccountRow = getAccountRow(accountId);
  const refs = new Map<string, ActiveListingRef>();

  let page = 1;
  let totalPages = 1;
  do {
    const result = await getMyeBaySellingActive(account, page, 100);
    totalPages = result.totalPages;
    for (const ref of result.items) {
      if (ref.itemId) refs.set(ref.itemId, ref);
    }
    page += 1;
  } while (page <= totalPages && page <= maxPages);

  const failed: SyncResult["failed"] = [];
  let stored = 0;

  const uniqueRefs = [...refs.values()];
  await mapLimit(uniqueRefs, 3, async (ref) => {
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

  return { accountId, fetched: uniqueRefs.length, stored, failed };
}

export function listListings(
  accountId?: string,
  query?: string,
  status?: ListingStatus,
): ListingSummary[] {
  const clauses: string[] = [];
  const params: unknown[] = [];

  if (accountId) {
    clauses.push("l.account_id = ?");
    params.push(accountId);
  }
  if (status) {
    clauses.push("l.status = ?");
    params.push(status);
  }
  if (query && query.trim()) {
    const like = `%${query.trim()}%`;
    clauses.push("(l.title LIKE ? OR l.sku LIKE ? OR l.ebay_item_id LIKE ?)");
    params.push(like, like, like);
  }

  const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
  return all<ListingRow>(
    `SELECT l.* FROM listings l ${where} ORDER BY l.updated_at DESC LIMIT 2000`,
    ...params,
  ).map(rowToSummary);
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
