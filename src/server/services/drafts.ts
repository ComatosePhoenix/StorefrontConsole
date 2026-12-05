import { run } from "../db.ts";
import { randomId } from "../crypto.ts";
import { rowToDetail, type ListingRow } from "../model.ts";
import { getAccountRow } from "./accounts.ts";
import { getListingRow, listingId, upsertListing } from "./listings.ts";
import { missingPolicyKinds, parsePictures, resolvePolicies } from "./policies.ts";
import { buildFixedPriceXml, marketplaceCurrency } from "../ebay/mapping.ts";
import { isAckSuccess, tradingCall, type EbayError } from "../ebay/trading.ts";
import { textOf } from "../ebay/xml.ts";
import { httpError } from "../http.ts";
import type {
  DraftInput,
  DraftUpdate,
  ItemSpecific,
  ListingActionResult,
  ListingDetail,
  TransferOverrides,
} from "../../shared/types.ts";

function clean(value: string | null | undefined): string | null {
  const trimmed = (value ?? "").trim();
  return trimmed ? trimmed : null;
}

function normalizePictures(values: string[] | undefined): string[] {
  return [
    ...new Set(
      (values ?? [])
        .map((value) => value.trim())
        .filter(Boolean),
    ),
  ].slice(0, 24);
}

function normalizeSpecifics(values: ItemSpecific[] | undefined): ItemSpecific[] {
  return (values ?? [])
    .map((specific) => ({
      name: specific.name.trim(),
      values: specific.values.map((value) => value.trim()).filter(Boolean),
    }))
    .filter((specific) => specific.name.length > 0 && specific.values.length > 0)
    .slice(0, 60);
}

/** Builds the flat-rate shipping node the Trading API expects for new listings. */
function shippingDetails(
  service: string | null | undefined,
  cost: number | null | undefined,
  currency: string,
): Record<string, unknown> {
  return {
    ShippingType: "Flat",
    ShippingServiceOptions: {
      ShippingServicePriority: 1,
      ShippingService: service || "USPSPriority",
      ShippingServiceCost: {
        "#text": Math.max(0, cost ?? 0).toFixed(2),
        "@_currencyID": currency,
      },
    },
  };
}

function returnPolicyDetails(
  accepted: boolean | null | undefined,
  within: string | null | undefined,
  paidBy: string | null | undefined,
): Record<string, unknown> {
  if (accepted === false) {
    return { ReturnsAcceptedOption: "ReturnsNotAccepted" };
  }
  return {
    ReturnsAcceptedOption: "ReturnsAccepted",
    ReturnsWithinOption: within || "Days_30",
    ShippingCostPaidByOption: paidBy || "Buyer",
  };
}

function requireDraft(id: string): ListingRow {
  const listing = getListingRow(id);
  if (listing.status !== "draft") {
    throw httpError(409, "Only local drafts can be edited or published from here.");
  }
  return listing;
}

/** Creates a local, never-published listing owned by one account. */
export function createDraft(input: DraftInput): ListingDetail {
  const account = getAccountRow(input.accountId);
  const now = Date.now();
  const id = listingId(account.id, randomId("draft_"));
  const currency = marketplaceCurrency(account.marketplace_id);

  upsertListing({
    id,
    account_id: account.id,
    ebay_item_id: null,
    sku: clean(input.sku),
    title: (input.title ?? "").trim(),
    subtitle: null,
    description: input.description ?? "",
    price: input.price ?? null,
    currency,
    quantity: Math.max(1, Math.trunc(input.quantity ?? 1)),
    quantity_sold: 0,
    category_id: clean(input.categoryId),
    category_name: clean(input.categoryName),
    condition_id: clean(input.conditionId),
    condition_description: clean(input.conditionDescription),
    listing_type: "FixedPriceItem",
    listing_duration: clean(input.listingDuration) ?? "GTC",
    country: clean(input.country),
    postal_code: clean(input.postalCode),
    location: clean(input.location),
    dispatch_time_max: input.dispatchTimeMax ?? null,
    item_specifics_json: JSON.stringify(normalizeSpecifics(input.itemSpecifics)),
    pictures_json: JSON.stringify(normalizePictures(input.pictures)),
    shipping_json: JSON.stringify(
      shippingDetails(input.shippingService, input.shippingCost, currency),
    ),
    return_policy_json: JSON.stringify(
      returnPolicyDetails(
        input.returnsAccepted,
        input.returnsWithin,
        input.returnShippingPaidBy,
      ),
    ),
    raw_item_json: null,
    raw_xml: null,
    status: "draft",
    source_transfer_id: null,
    last_synced_at: null,
    created_at: now,
    updated_at: now,
  });

  return rowToDetail(getListingRow(id));
}

/** Copies any stored listing into a new local draft for reuse before publishing. */
export function duplicateAsDraft(sourceId: string): ListingDetail {
  const source = getListingRow(sourceId);
  const now = Date.now();
  const id = listingId(source.account_id, randomId("draft_"));

  upsertListing({
    ...source,
    id,
    ebay_item_id: null,
    quantity_sold: 0,
    status: "draft",
    source_transfer_id: null,
    last_synced_at: null,
    raw_item_json: null,
    raw_xml: null,
    created_at: now,
    updated_at: now,
  });

  return rowToDetail(getListingRow(id));
}

/** Saves edits to a draft locally. Nothing is sent to eBay. */
export function updateDraft(id: string, patch: DraftUpdate): ListingDetail {
  const listing = requireDraft(id);

  upsertListing({
    ...listing,
    title: patch.title !== undefined ? patch.title.trim() : listing.title,
    description: patch.description !== undefined ? patch.description : listing.description,
    price: patch.price !== undefined ? patch.price : listing.price,
    quantity:
      patch.quantity !== undefined
        ? Math.max(1, Math.trunc(patch.quantity))
        : listing.quantity,
    category_id:
      patch.categoryId !== undefined ? clean(patch.categoryId) : listing.category_id,
    category_name:
      patch.categoryName !== undefined ? clean(patch.categoryName) : listing.category_name,
    sku: patch.sku !== undefined ? clean(patch.sku) : listing.sku,
    condition_id:
      patch.conditionId !== undefined ? clean(patch.conditionId) : listing.condition_id,
    condition_description:
      patch.conditionDescription !== undefined
        ? clean(patch.conditionDescription)
        : listing.condition_description,
    listing_duration:
      patch.listingDuration !== undefined
        ? clean(patch.listingDuration) ?? "GTC"
        : listing.listing_duration,
    dispatch_time_max:
      patch.dispatchTimeMax !== undefined
        ? patch.dispatchTimeMax
        : listing.dispatch_time_max,
    country: patch.country !== undefined ? clean(patch.country) : listing.country,
    postal_code:
      patch.postalCode !== undefined ? clean(patch.postalCode) : listing.postal_code,
    location: patch.location !== undefined ? clean(patch.location) : listing.location,
    pictures_json:
      patch.pictures !== undefined
        ? JSON.stringify(normalizePictures(patch.pictures))
        : listing.pictures_json,
    item_specifics_json:
      patch.itemSpecifics !== undefined
        ? JSON.stringify(normalizeSpecifics(patch.itemSpecifics))
        : listing.item_specifics_json,
    shipping_json:
      patch.shippingService !== undefined || patch.shippingCost !== undefined
        ? JSON.stringify(
            shippingDetails(
              patch.shippingService,
              patch.shippingCost,
              listing.currency ?? "USD",
            ),
          )
        : listing.shipping_json,
    return_policy_json:
      patch.returnsAccepted !== undefined ||
      patch.returnsWithin !== undefined ||
      patch.returnShippingPaidBy !== undefined
        ? JSON.stringify(
            returnPolicyDetails(
              patch.returnsAccepted,
              patch.returnsWithin,
              patch.returnShippingPaidBy,
            ),
          )
        : listing.return_policy_json,
    updated_at: Date.now(),
  });

  return rowToDetail(getListingRow(id));
}

function errorsOf(response: {
  errors: EbayError[];
}): ListingActionResult["errors"] {
  return response.errors
    .filter((error) => error.severity !== "Warning")
    .map((error) => ({
      code: error.code,
      message: error.longMessage || error.shortMessage,
      severity: error.severity,
    }));
}

function warningsOf(response: { errors: EbayError[] }): string[] {
  return [
    ...new Set(
      response.errors
        .filter((error) => error.severity === "Warning")
        .map(
          (error) =>
            `${error.code ? `[${error.code}] ` : ""}${error.longMessage || error.shortMessage}`,
        )
        .filter(Boolean),
    ),
  ];
}

/**
 * Publishes a draft to its own account with AddFixedPriceItem. On success the
 * local draft row is replaced by an active row under the new eBay item id.
 */
export async function publishDraft(
  id: string,
  overrides: TransferOverrides = {},
): Promise<ListingActionResult> {
  const listing = requireDraft(id);
  const account = getAccountRow(listing.account_id);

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
    root: "AddFixedPriceItemRequest",
    listing,
    pictures,
    overrides,
    businessPolicies,
    policyIds,
    targetMarketplaceId: account.marketplace_id,
  });

  const response = await tradingCall(account, "AddFixedPriceItem", xml);
  const success = isAckSuccess(response.ack);
  const warnings = [
    ...new Set([...buildWarnings, ...warningsOf(response)]),
  ];

  let current = listing;
  if (success) {
    const newItemId = textOf(response.node.ItemID).trim();
    if (!newItemId) {
      warnings.push(
        "eBay accepted the draft but did not return a new item id. Sync this account to reconcile.",
      );
    } else {
      const now = Date.now();
      const newId = listingId(account.id, newItemId);
      upsertListing({
        ...listing,
        id: newId,
        ebay_item_id: newItemId,
        title: (overrides.title ?? listing.title).trim(),
        description: overrides.description ?? listing.description,
        price: overrides.price ?? listing.price,
        quantity: Math.max(1, Math.trunc(overrides.quantity ?? listing.quantity)),
        category_id: overrides.categoryId ?? listing.category_id,
        sku: overrides.sku ?? listing.sku,
        dispatch_time_max:
          overrides.dispatchTimeMax ?? listing.dispatch_time_max,
        listing_duration:
          overrides.listingDuration ?? listing.listing_duration,
        currency: listing.currency ?? marketplaceCurrency(account.marketplace_id),
        status: "active",
        last_synced_at: now,
        created_at: now,
        updated_at: now,
      });
      run("DELETE FROM listings WHERE id = ?", listing.id);
      current = getListingRow(newId);
    }
  }

  return {
    ack: response.ack,
    success,
    errors: errorsOf(response),
    warnings,
    requestXml: xml,
    responseXml: response.xml,
    listing: rowToDetail(current),
  };
}
