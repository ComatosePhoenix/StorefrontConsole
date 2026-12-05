import { run } from "../db.ts";
import { randomId } from "../crypto.ts";
import { rowToDetail, type ListingRow } from "../model.ts";
import { getAccountRow } from "./accounts.ts";
import { getListingRow, upsertListing } from "./listings.ts";
import { missingPolicyKinds, parsePictures, resolvePolicies } from "./policies.ts";
import { buildFixedPriceXml } from "../ebay/mapping.ts";
import {
  errorSummary,
  isAckSuccess,
  tradingCall,
  type EbayError,
} from "../ebay/trading.ts";
import { httpError } from "../http.ts";
import type { ReviseResult, TransferOverrides } from "../../shared/types.ts";

function uniqueStrings(values: string[]): string[] {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))];
}

/**
 * Pushes edited fields back to the listing's own eBay account with
 * ReviseFixedPriceItem. Only fixed-price listings are supported: auctions need
 * ReviseItem and different rules.
 */
export async function reviseListing(
  listingId: string,
  overrides: TransferOverrides,
): Promise<ReviseResult> {
  const listing = getListingRow(listingId);
  const account = getAccountRow(listing.account_id);

  if (!listing.ebay_item_id) {
    throw httpError(400, "This listing has no eBay item id yet. Sync it before revising.");
  }
  if ((listing.listing_type ?? "").toLowerCase().includes("auction")) {
    throw httpError(400, "Only fixed-price listings can be revised from this screen.");
  }

  const { businessPolicies, policyIds } = resolvePolicies(account);
  if (businessPolicies) {
    const missing = missingPolicyKinds(policyIds);
    if (missing.length > 0) {
      throw httpError(
        400,
        `This account uses business policies but is missing: ${missing.join(", ")}. Fetch policies on the Accounts page and choose defaults.`,
      );
    }
  }

  const pictures = parsePictures(listing.pictures_json);

  const { xml, warnings: buildWarnings } = buildFixedPriceXml({
    root: "ReviseFixedPriceItemRequest",
    listing,
    pictures,
    overrides,
    businessPolicies,
    policyIds,
    targetMarketplaceId: account.marketplace_id,
    itemId: listing.ebay_item_id,
  });

  const response = await tradingCall(account, "ReviseFixedPriceItem", xml);
  const success = isAckSuccess(response.ack);

  const responseWarnings = response.errors
    .filter((error) => error.severity === "Warning")
    .map((error) => `${error.code ? `[${error.code}] ` : ""}${error.longMessage || error.shortMessage}`);

  const warnings = uniqueStrings([...buildWarnings, ...responseWarnings]);
  const errors = response.errors.filter((error) => error.severity !== "Warning");
  const failureMessage = success
    ? null
    : errorSummary(response.errors) || `eBay returned ${response.ack}`;

  run(
    `INSERT INTO revisions (
       id, listing_id, account_id, status, error, warnings_json,
       request_xml, response_xml, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    randomId("rev_"),
    listing.id,
    account.id,
    success ? "revised" : "failed",
    failureMessage,
    JSON.stringify(warnings),
    xml,
    response.xml,
    Date.now(),
  );

  if (success) {
    applyOverridesLocally(listing, overrides);
  }

  return {
    ack: response.ack,
    success,
    errors: errors.map((error: EbayError) => ({
      code: error.code,
      message: error.longMessage || error.shortMessage,
      severity: error.severity,
    })),
    warnings,
    requestXml: xml,
    responseXml: response.xml,
    listing: rowToDetail(getListingRow(listing.id)),
  };
}

/** Keeps the local copy in step with what was just sent to eBay. */
function applyOverridesLocally(listing: ListingRow, overrides: TransferOverrides): void {
  upsertListing({
    ...listing,
    title: (overrides.title ?? listing.title).trim(),
    description: overrides.description ?? listing.description,
    price: overrides.price ?? listing.price,
    quantity: Math.max(1, Math.trunc(overrides.quantity ?? listing.quantity)),
    category_id: overrides.categoryId ?? listing.category_id,
    sku: overrides.sku ?? listing.sku,
    dispatch_time_max: overrides.dispatchTimeMax ?? listing.dispatch_time_max,
    listing_duration: overrides.listingDuration ?? listing.listing_duration,
    updated_at: Date.now(),
  });
}
