import { all, get, run } from "../db.ts";
import {
  rowToAccount,
  rowToTransfer,
  type AccountRow,
  type ListingRow,
  type TransferRow,
} from "../model.ts";
import { randomId } from "../crypto.ts";
import { getAccountRow } from "./accounts.ts";
import { endSourceAfterTransfer } from "./lifecycle.ts";
import { getListingRow, listingId, upsertListing } from "./listings.ts";
import { missingPolicyKinds, resolvePolicies } from "./policies.ts";
import { buildFixedPriceXml } from "../ebay/mapping.ts";
import { createImageFromUrl } from "../ebay/media.ts";
import {
  errorSummary,
  isAckSuccess,
  tradingCall,
  type EbayError,
} from "../ebay/trading.ts";
import { textOf } from "../ebay/xml.ts";
import { httpError } from "../http.ts";
import type {
  BulkTransferItemResult,
  BulkTransferRequest,
  BulkTransferResult,
  ImageMode,
  TransferPage,
  TransferRequest,
  TransferResult,
} from "../../shared/types.ts";

function uniqueStrings(values: string[]): string[] {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))];
}

async function resolvePictures(
  target: AccountRow,
  source: ListingRow,
  mode: ImageMode,
): Promise<{ pictures: string[]; warnings: string[] }> {
  const original = uniqueStrings(
    (() => {
      try {
        return JSON.parse(source.pictures_json) as string[];
      } catch {
        return [];
      }
    })(),
  );

  if (mode !== "rehost" || original.length === 0) {
    return { pictures: original, warnings: [] };
  }

  const warnings: string[] = [];
  const rehosted = await Promise.all(
    original.slice(0, 12).map(async (url) => {
      const next = await createImageFromUrl(target, url);
      if (!next) warnings.push(`Could not re-host image, reusing source URL: ${url}`);
      return next ?? url;
    }),
  );

  return { pictures: uniqueStrings(rehosted), warnings };
}

export async function runTransfer(
  request: TransferRequest,
  mode: "verify" | "create",
): Promise<TransferResult> {
  const listing = getListingRow(request.sourceListingId);
  const source = getAccountRow(listing.account_id);
  const target = getAccountRow(request.targetAccountId);

  if (source.id === target.id) {
    throw httpError(400, "Source and target accounts are the same.");
  }
  if (source.environment !== target.environment) {
    throw httpError(
      400,
      "Source and target accounts belong to different eBay environments.",
    );
  }

  const { businessPolicies, policyIds } = resolvePolicies(target);
  if (businessPolicies) {
    const missing = missingPolicyKinds(policyIds);
    if (missing.length > 0) {
      throw httpError(
        400,
        `Target account uses business policies but is missing: ${missing.join(", ")}. Fetch policies on the Accounts page and choose defaults.`,
      );
    }
  }

  const { pictures, warnings: imageWarnings } = await resolvePictures(
    target,
    listing,
    request.imageMode ?? "reuse",
  );

  const { xml, warnings: buildWarnings } = buildFixedPriceXml({
    root: mode === "verify" ? "VerifyAddFixedPriceItemRequest" : "AddFixedPriceItemRequest",
    listing,
    pictures,
    overrides: request.overrides ?? {},
    businessPolicies,
    policyIds,
    targetMarketplaceId: target.marketplace_id,
  });

  const callName = mode === "verify" ? "VerifyAddFixedPriceItem" : "AddFixedPriceItem";
  const response = await tradingCall(target, callName, xml);
  const success = isAckSuccess(response.ack);

  const responseWarnings = response.errors
    .filter((error) => error.severity === "Warning")
    .map((error) => `${error.code ? `[${error.code}] ` : ""}${error.longMessage || error.shortMessage}`);

  const warnings = uniqueStrings([...imageWarnings, ...buildWarnings, ...responseWarnings]);
  const errors = response.errors.filter((error) => error.severity !== "Warning");
  const failureMessage = success ? null : errorSummary(response.errors) || `eBay returned ${response.ack}`;

  const transferId = randomId("tr_");
  const now = Date.now();
  const status = success ? (mode === "verify" ? "verified" : "created") : "failed";

  let newItemId: string | null = null;
  if (mode === "create" && success) {
    newItemId = textOf(response.node.ItemID).trim() || null;
  }

  // A transfer moves the listing: once the copy exists, end the original so the
  // same item is not live in two storefronts. A failed end is a warning, not a
  // failed transfer, because the target listing was created successfully.
  if (mode === "create" && success && newItemId && request.endSource !== false) {
    const outcome = await endSourceAfterTransfer(source, listing);
    if (!outcome.ok) {
      warnings.push(
        `Created on the target, but the source listing was not ended: ${outcome.message}`,
      );
    }
  }

  run(
    `INSERT INTO transfers (
       id, source_listing_id, source_account_id, target_account_id, status,
       new_item_id, error, warnings_json, request_xml, response_xml, created_at, finished_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    transferId,
    listing.id,
    source.id,
    target.id,
    status,
    newItemId,
    failureMessage,
    JSON.stringify(warnings),
    xml,
    response.xml,
    now,
    now,
  );

  if (mode === "create" && success && newItemId) {
    mirrorCreatedListing(listing, target, newItemId, request, pictures, transferId);
  }

  const transfer = rowToTransfer(
    {
      id: transferId,
      source_listing_id: listing.id,
      source_account_id: source.id,
      target_account_id: target.id,
      status,
      new_item_id: newItemId,
      error: failureMessage,
      warnings_json: JSON.stringify(warnings),
      request_xml: xml,
      response_xml: response.xml,
      created_at: now,
      finished_at: now,
    },
    rowToAccount(source).username,
    rowToAccount(target).username,
  );

  return {
    transfer,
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
  };
}

const BULK_LIMIT = 50;

/**
 * Moves several listings into one target account, one at a time. Each listing
 * uses the same create-then-end path as a single transfer, so one failure does
 * not stop the rest of the batch.
 */
export async function bulkTransfer(
  request: BulkTransferRequest,
): Promise<BulkTransferResult> {
  const ids = [...new Set(request.sourceListingIds)];
  if (ids.length === 0) {
    throw httpError(400, "Select at least one listing to move.");
  }
  if (ids.length > BULK_LIMIT) {
    throw httpError(400, `Move at most ${BULK_LIMIT} listings at a time.`);
  }

  const target = getAccountRow(request.targetAccountId);
  const { businessPolicies, policyIds } = resolvePolicies(target);
  if (businessPolicies) {
    const missing = missingPolicyKinds(policyIds);
    if (missing.length > 0) {
      throw httpError(
        400,
        `Target account uses business policies but is missing: ${missing.join(", ")}. Fetch policies on the Accounts page and choose defaults.`,
      );
    }
  }

  const results: BulkTransferItemResult[] = [];

  // Sequential on purpose: keeps eBay rate limits and source-end order predictable.
  for (const id of ids) {
    let listing: ListingRow | null = null;
    try {
      listing = getListingRow(id);

      if (!listing.ebay_item_id) {
        throw httpError(
          409,
          "Only live eBay listings can be moved. Publish or sync this listing first.",
        );
      }
      if (listing.status !== "active") {
        throw httpError(409, `Only active listings can be moved (this one is ${listing.status}).`);
      }
      if (listing.account_id === target.id) {
        throw httpError(409, "This listing is already on the target account.");
      }
      if (listing.listing_type && listing.listing_type !== "FixedPriceItem") {
        throw httpError(409, "Only fixed-price listings can be moved.");
      }

      const result = await runTransfer(
        {
          sourceListingId: id,
          targetAccountId: target.id,
          imageMode: request.imageMode,
          endSource: request.endSource,
        },
        "create",
      );

      const failure = result.success
        ? null
        : result.errors.map((error) => error.message).filter(Boolean).join("; ") ||
          "eBay did not create the listing.";

      results.push({
        listingId: id,
        sourceAccountId: listing.account_id,
        title: listing.title || listing.ebay_item_id || id,
        status: result.success ? "created" : "failed",
        newItemId: result.transfer.newItemId,
        transferId: result.transfer.id,
        error: failure,
        warnings: result.warnings,
      });
    } catch (err) {
      results.push({
        listingId: id,
        sourceAccountId: listing?.account_id ?? "",
        title: listing?.title || listing?.ebay_item_id || id,
        status: "failed",
        newItemId: null,
        transferId: null,
        error: (err as Error).message,
        warnings: [],
      });
    }
  }

  const succeeded = results.filter((result) => result.status === "created").length;

  return {
    targetAccountId: target.id,
    targetAccountName: target.username,
    endSource: request.endSource !== false,
    total: results.length,
    succeeded,
    failed: results.length - succeeded,
    results,
  };
}

function mirrorCreatedListing(
  source: ListingRow,
  target: AccountRow,
  newItemId: string,
  request: TransferRequest,
  pictures: string[],
  transferId: string,
): void {
  const overrides = request.overrides ?? {};
  const now = Date.now();
  upsertListing({
    id: listingId(target.id, newItemId),
    account_id: target.id,
    ebay_item_id: newItemId,
    sku: overrides.sku ?? source.sku,
    title: (overrides.title ?? source.title).trim(),
    subtitle: source.subtitle,
    description: overrides.description ?? source.description,
    price: overrides.price ?? source.price,
    currency: source.currency,
    quantity: Math.max(1, Math.trunc(overrides.quantity ?? source.quantity)),
    quantity_sold: 0,
    category_id: overrides.categoryId ?? source.category_id,
    category_name: source.category_name,
    condition_id: source.condition_id,
    condition_description: source.condition_description,
    listing_type: source.listing_type,
    listing_duration: overrides.listingDuration ?? source.listing_duration,
    country: source.country,
    postal_code: source.postal_code,
    location: source.location,
    dispatch_time_max: overrides.dispatchTimeMax ?? source.dispatch_time_max,
    item_specifics_json: source.item_specifics_json,
    pictures_json: JSON.stringify(pictures),
    shipping_json: source.shipping_json,
    return_policy_json: source.return_policy_json,
    raw_item_json: null,
    raw_xml: null,
    status: "active",
    source_transfer_id: transferId,
    last_synced_at: null,
    created_at: now,
    updated_at: now,
  });
}

export interface ListTransfersOptions {
  page?: number;
  pageSize?: number;
  sort?: "when" | "status";
  direction?: "asc" | "desc";
}

export function listTransfersPage(options: ListTransfersOptions = {}): TransferPage {
  const total =
    get<{ count: number }>("SELECT COUNT(*) AS count FROM transfers")?.count ?? 0;
  const pageSize = Math.min(
    200,
    Math.max(10, Math.trunc(options.pageSize ?? 25)),
  );
  const pageCount = total === 0 ? 0 : Math.ceil(total / pageSize);
  const page =
    pageCount === 0
      ? 1
      : Math.min(Math.max(1, Math.trunc(options.page ?? 1)), pageCount);

  const sort = options.sort === "status" ? "status" : "when";
  const direction =
    options.direction === "asc"
      ? "asc"
      : options.direction === "desc"
        ? "desc"
        : sort === "when"
          ? "desc"
          : "asc";
  const dirSql = direction === "asc" ? "ASC" : "DESC";
  const orderBy =
    sort === "status"
      ? `t.status ${dirSql}, t.created_at DESC, t.id ASC`
      : `t.created_at ${dirSql}, t.id ASC`;

  const rows = all<TransferRow>(
    `SELECT t.*,
            sa.username AS source_name,
            ta.username AS target_name
     FROM transfers t
     LEFT JOIN accounts sa ON sa.id = t.source_account_id
     LEFT JOIN accounts ta ON ta.id = t.target_account_id
     ORDER BY ${orderBy}
     LIMIT ? OFFSET ?`,
    pageSize,
    (page - 1) * pageSize,
  ) as unknown as (TransferRow & { source_name: string | null; target_name: string | null })[];

  return {
    items: rows.map((row) => rowToTransfer(row, row.source_name, row.target_name)),
    total,
    page,
    pageSize,
    pageCount,
  };
}

export function getTransfer(id: string): TransferResult | null {
  const row = get<TransferRow>("SELECT * FROM transfers WHERE id = ?", id);
  if (!row) return null;
  return {
    transfer: rowToTransfer(row),
    ack: row.status === "failed" ? "Failure" : "Success",
    success: row.status !== "failed",
    errors: row.error
      ? [{ code: "", message: row.error, severity: "Error" }]
      : [],
    warnings: JSON.parse(row.warnings_json) as string[],
    requestXml: row.request_xml ?? "",
    responseXml: row.response_xml ?? "",
  };
}
