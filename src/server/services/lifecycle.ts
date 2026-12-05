import { run } from "../db.ts";
import { rowToDetail, type AccountRow, type ListingRow } from "../model.ts";
import { getAccountRow } from "./accounts.ts";
import {
  getListingRow,
  listingId,
  markListingEnded,
  upsertListing,
} from "./listings.ts";
import {
  endListing,
  errorSummary,
  isAckSuccess,
  relistListing,
  type EbayError,
  type TradingExchange,
} from "../ebay/trading.ts";
import { textOf } from "../ebay/xml.ts";
import { httpError } from "../http.ts";
import type { ListingActionResult } from "../../shared/types.ts";

function errorsOf(response: TradingExchange): ListingActionResult["errors"] {
  return response.errors
    .filter((error) => error.severity !== "Warning")
    .map((error: EbayError) => ({
      code: error.code,
      message: error.longMessage || error.shortMessage,
      severity: error.severity,
    }));
}

function warningsOf(response: TradingExchange): string[] {
  const warnings = response.errors
    .filter((error) => error.severity === "Warning")
    .map(
      (error) =>
        `${error.code ? `[${error.code}] ` : ""}${error.longMessage || error.shortMessage}`,
    );
  return [...new Set(warnings.filter(Boolean))];
}

function requireItemId(listing: ListingRow): string {
  if (!listing.ebay_item_id) {
    throw httpError(400, "This listing has no eBay item id yet. Sync it before changing it.");
  }
  return listing.ebay_item_id;
}

function actionResult(
  response: TradingExchange,
  listing: ListingRow,
): ListingActionResult {
  return {
    ack: response.ack,
    success: isAckSuccess(response.ack),
    errors: errorsOf(response),
    warnings: warningsOf(response),
    requestXml: response.requestXml,
    responseXml: response.xml,
    listing: rowToDetail(listing),
  };
}

/**
 * Ends the listing on eBay but keeps the local record, marked as ended. Buyers
 * stop seeing it and the transfer/revise history stays intact.
 */
export async function deactivateListing(id: string): Promise<ListingActionResult> {
  const listing = getListingRow(id);
  const account = getAccountRow(listing.account_id);
  const itemId = requireItemId(listing);

  if (listing.status === "ended") {
    throw httpError(409, "This listing is already ended.");
  }

  const response = await endListing(account, itemId, listing.listing_type);
  if (isAckSuccess(response.ack)) {
    markListingEnded(listing.id);
  }

  return actionResult(response, getListingRow(listing.id));
}

/**
 * Relists an ended listing. eBay issues a new item id, so the old local row is
 * marked ended and a fresh row is stored under the new id.
 */
export async function activateListing(id: string): Promise<ListingActionResult> {
  const listing = getListingRow(id);
  const account = getAccountRow(listing.account_id);
  const itemId = requireItemId(listing);

  if (listing.status === "active") {
    throw httpError(409, "This listing is already active.");
  }

  const response = await relistListing(account, itemId, listing.listing_type);
  const success = isAckSuccess(response.ack);
  const warnings = warningsOf(response);

  let current = listing;
  if (success) {
    const newItemId = textOf(response.node.ItemID).trim();
    if (!newItemId) {
      warnings.push(
        "eBay accepted the relist but did not return a new item id. Sync this account to reconcile.",
      );
    } else {
      const now = Date.now();
      const newId = listingId(account.id, newItemId);
      markListingEnded(listing.id);

      if (newId === listing.id) {
        run(
          "UPDATE listings SET status = 'active', updated_at = ? WHERE id = ?",
          now,
          listing.id,
        );
      } else {
        upsertListing({
          ...listing,
          id: newId,
          ebay_item_id: newItemId,
          status: "active",
          last_synced_at: now,
          created_at: now,
          updated_at: now,
        });
      }

      current = getListingRow(newId === listing.id ? listing.id : newId);
    }
  }

  return {
    ack: response.ack,
    success,
    errors: errorsOf(response),
    warnings: [...new Set(warnings)],
    requestXml: response.requestXml,
    responseXml: response.xml,
    listing: rowToDetail(current),
  };
}

/**
 * Removes a listing from this app. When it is still live and endOnEbay is set,
 * it is ended first so the app never silently drops a live listing.
 */
export async function removeListing(
  id: string,
  endOnEbay: boolean,
): Promise<{ ok: true; ended: boolean }> {
  const listing = getListingRow(id);
  let ended = false;

  if (endOnEbay && listing.status === "active" && listing.ebay_item_id) {
    const account = getAccountRow(listing.account_id);
    const response = await endListing(account, listing.ebay_item_id, listing.listing_type);
    if (!isAckSuccess(response.ack)) {
      throw httpError(
        502,
        `Could not end the listing on eBay: ${errorSummary(response.errors) || response.ack}`,
      );
    }
    ended = true;
  }

  run("DELETE FROM listings WHERE id = ?", id);
  return { ok: true, ended };
}

/**
 * Used by transfers: after the copy exists on the target, end the original so a
 * "move" does not leave the same item live in two storefronts. Failures are
 * returned instead of thrown so the successful copy is still recorded.
 */
export async function endSourceAfterTransfer(
  account: AccountRow,
  listing: ListingRow,
): Promise<{ ok: boolean; message: string }> {
  if (listing.status !== "active" || !listing.ebay_item_id) {
    return { ok: true, message: "" };
  }

  try {
    const response = await endListing(account, listing.ebay_item_id, listing.listing_type);
    if (isAckSuccess(response.ack)) {
      markListingEnded(listing.id);
      return { ok: true, message: "" };
    }
    return {
      ok: false,
      message: errorSummary(response.errors) || `eBay returned ${response.ack}`,
    };
  } catch (err) {
    return { ok: false, message: (err as Error).message };
  }
}
