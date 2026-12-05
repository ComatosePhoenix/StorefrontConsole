import type { ItemSpecific, TransferOverrides } from "../../shared/types.ts";
import type { ListingRow } from "../model.ts";
import {
  asArray,
  attr,
  cdata,
  el,
  numberOrNull,
  serializeNode,
  textOf,
} from "./xml.ts";

export interface NormalizedListing {
  ebay_item_id: string;
  sku: string | null;
  title: string;
  subtitle: string | null;
  description: string;
  price: number | null;
  currency: string | null;
  quantity: number;
  quantity_sold: number;
  category_id: string | null;
  category_name: string | null;
  condition_id: string | null;
  condition_description: string | null;
  listing_type: string | null;
  listing_duration: string | null;
  country: string | null;
  postal_code: string | null;
  location: string | null;
  dispatch_time_max: number | null;
  item_specifics: ItemSpecific[];
  pictures: string[];
  shipping: unknown;
  return_policy: unknown;
}

function intOf(value: unknown, fallback: number | null): number | null {
  const num = numberOrNull(value);
  return num === null ? fallback : Math.trunc(num);
}

export function normalizeItem(
  itemId: string,
  item: Record<string, unknown>,
): NormalizedListing {
  const sellingStatus = item.SellingStatus as Record<string, unknown> | undefined;
  const listingDetails = item.ListingDetails as Record<string, unknown> | undefined;
  const priceNode = sellingStatus?.CurrentPrice ?? listingDetails?.StartPrice;

  const primaryCategory = item.PrimaryCategory as Record<string, unknown> | undefined;
  const pictureDetails = item.PictureDetails as Record<string, unknown> | undefined;
  const itemSpecifics = item.ItemSpecifics as Record<string, unknown> | undefined;

  const specifics: ItemSpecific[] = asArray(itemSpecifics?.NameValueList)
    .map((raw) => {
      const node = raw as Record<string, unknown>;
      return {
        name: textOf(node.Name).trim(),
        values: asArray(node.Value)
          .map((value) => textOf(value).trim())
          .filter(Boolean),
      };
    })
    .filter((specific) => specific.name.length > 0 && specific.values.length > 0);

  const pictures = asArray(pictureDetails?.PictureURL)
    .map((url) => textOf(url).trim())
    .filter(Boolean);

  const sku = textOf(item.SKU).trim();

  return {
    ebay_item_id: itemId,
    sku: sku || null,
    title: textOf(item.Title).trim(),
    subtitle: textOf(item.SubTitle).trim() || null,
    description: textOf(item.Description),
    price: numberOrNull(priceNode),
    currency: attr(priceNode, "currencyID") ?? (textOf(item.Currency) || null),
    quantity: intOf(item.Quantity, 1) ?? 1,
    quantity_sold: intOf(sellingStatus?.QuantitySold, 0) ?? 0,
    category_id: textOf(primaryCategory?.CategoryID) || null,
    category_name: textOf(primaryCategory?.CategoryName) || null,
    condition_id: textOf(item.ConditionID) || null,
    condition_description: textOf(item.ConditionDescription) || null,
    listing_type: textOf(item.ListingType) || null,
    listing_duration: textOf(item.ListingDuration) || null,
    country: textOf(item.Country) || null,
    postal_code: textOf(item.PostalCode) || null,
    location: textOf(item.Location) || null,
    dispatch_time_max: intOf(item.DispatchTimeMax, null),
    item_specifics: specifics,
    pictures,
    shipping: item.ShippingDetails ?? null,
    return_policy: item.ReturnPolicy ?? null,
  };
}

const MARKETPLACE_CURRENCY: Record<string, string> = {
  EBAY_US: "USD",
  EBAY_CA: "CAD",
  EBAY_GB: "GBP",
  EBAY_AU: "AUD",
  EBAY_DE: "EUR",
  EBAY_FR: "EUR",
  EBAY_IT: "EUR",
  EBAY_ES: "EUR",
  EBAY_IE: "EUR",
  EBAY_NL: "EUR",
  EBAY_AT: "EUR",
  EBAY_BE: "EUR",
  EBAY_CH: "CHF",
  EBAY_HK: "HKD",
  EBAY_SG: "SGD",
  EBAY_MY: "MYR",
  EBAY_PH: "PHP",
  EBAY_PL: "PLN",
};

/** Currency used by the target marketplace when a listing is first created. */
export function marketplaceCurrency(marketplaceId: string): string {
  return MARKETPLACE_CURRENCY[marketplaceId] ?? "USD";
}

export type BuildRoot =
  | "AddFixedPriceItemRequest"
  | "VerifyAddFixedPriceItemRequest"
  | "ReviseFixedPriceItemRequest";

export interface BuildInput {
  root: BuildRoot;
  listing: ListingRow;
  pictures: string[];
  overrides: TransferOverrides;
  businessPolicies: boolean;
  policyIds: {
    fulfillment?: string;
    payment?: string;
    return?: string;
  };
  targetMarketplaceId: string;
  /** Required when root is ReviseFixedPriceItemRequest. */
  itemId?: string;
}

export interface BuildResult {
  xml: string;
  warnings: string[];
}

function parseJson(value: string | null): unknown {
  if (!value) return null;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

export function buildFixedPriceXml(input: BuildInput): BuildResult {
  const { listing, overrides, pictures } = input;
  const warnings: string[] = [];

  const isRevise = input.root === "ReviseFixedPriceItemRequest";
  if (isRevise && !input.itemId) {
    throw new Error("ReviseFixedPriceItemRequest requires an item id.");
  }

  const targetCurrency = marketplaceCurrency(input.targetMarketplaceId);
  const sourceCurrency = listing.currency ?? targetCurrency;
  // An existing listing cannot change currency, so a revise keeps the original one.
  const currency = isRevise ? sourceCurrency : targetCurrency;
  if (!isRevise && sourceCurrency !== targetCurrency) {
    warnings.push(
      `Source currency ${sourceCurrency} differs from target marketplace currency ${targetCurrency}. eBay may reject the price.`,
    );
  }

  const title = (overrides.title ?? listing.title).trim();
  if (!title) warnings.push("Title is empty.");
  if (title.length > 80) warnings.push(`Title is ${title.length} characters; eBay's limit is 80.`);

  const price = overrides.price ?? listing.price ?? 0;
  if (!(price > 0)) warnings.push("Price must be greater than zero.");

  const quantity = Math.max(1, Math.trunc(overrides.quantity ?? listing.quantity ?? 1));
  const categoryId = (overrides.categoryId ?? listing.category_id ?? "").trim();
  if (!categoryId) warnings.push("No eBay category id is set.");

  const description = overrides.description ?? listing.description ?? "";
  if (!description.trim()) warnings.push("Description is empty.");

  if (pictures.length === 0) warnings.push("Listing has no pictures.");

  const sku = (overrides.sku ?? listing.sku ?? "").trim();
  if (sku.length > 50) warnings.push("SKU is longer than 50 characters.");

  const listingDuration =
    overrides.listingDuration ?? listing.listing_duration ?? "GTC";
  const dispatchTimeMax = overrides.dispatchTimeMax ?? listing.dispatch_time_max ?? 3;

  const conditionId = listing.condition_id ?? "";
  if (!conditionId) warnings.push("Condition id is missing; eBay may require one.");

  const itemSpecifics: ItemSpecific[] = (() => {
    try {
      return JSON.parse(listing.item_specifics_json) as ItemSpecific[];
    } catch {
      return [];
    }
  })()
    .filter((specific) => specific.name.trim() && specific.values.length > 0)
    .slice(0, 60);

  const parts: string[] = [];

  if (isRevise) parts.push(el("ItemID", input.itemId as string));
  parts.push(el("Title", title));
  if (listing.subtitle) parts.push(el("Subtitle", listing.subtitle));
  if (sku) parts.push(el("SKU", sku));
  if (description) {
    parts.push(`<Description><![CDATA[${cdata(description)}]]></Description>`);
  }
  if (categoryId) {
    parts.push(`<PrimaryCategory>${el("CategoryID", categoryId)}</PrimaryCategory>`);
  }
  if (pictures.length > 0) {
    parts.push(
      `<PictureDetails>${pictures
        .slice(0, 24)
        .map((url) => el("PictureURL", url))
        .join("")}</PictureDetails>`,
    );
  }

  parts.push(el("ListingDuration", listingDuration));
  if (!isRevise) parts.push(el("ListingType", "FixedPriceItem"));
  if (listing.location) parts.push(el("Location", listing.location));
  if (listing.postal_code) parts.push(el("PostalCode", listing.postal_code));
  parts.push(el("Country", listing.country ?? "US"));
  parts.push(el("Currency", currency));
  parts.push(el("StartPrice", price.toFixed(2), { currencyID: currency }));
  parts.push(el("Quantity", quantity));
  if (conditionId) parts.push(el("ConditionID", conditionId));
  if (listing.condition_description) {
    parts.push(el("ConditionDescription", listing.condition_description));
  }

  if (itemSpecifics.length > 0) {
    const lists = itemSpecifics
      .map(
        (specific) =>
          `<NameValueList>${el("Name", specific.name)}${specific.values
            .map((value) => el("Value", value))
            .join("")}</NameValueList>`,
      )
      .join("");
    parts.push(`<ItemSpecifics>${lists}</ItemSpecifics>`);
  }

  const policyComplete =
    Boolean(input.policyIds.fulfillment) &&
    Boolean(input.policyIds.payment) &&
    Boolean(input.policyIds.return);

  if (input.businessPolicies) {
    if (!policyComplete) {
      warnings.push(
        "Target account uses business policies but fulfillment/payment/return policy ids are incomplete.",
      );
    } else {
      parts.push(
        `<SellerProfiles>` +
          `<SellerShippingProfile>${el("ShippingProfileID", input.policyIds.fulfillment)}</SellerShippingProfile>` +
          `<SellerReturnProfile>${el("ReturnProfileID", input.policyIds.return)}</SellerReturnProfile>` +
          `<SellerPaymentProfile>${el("PaymentProfileID", input.policyIds.payment)}</SellerPaymentProfile>` +
          `</SellerProfiles>`,
      );
    }
  } else {
    if (dispatchTimeMax) parts.push(el("DispatchTimeMax", Math.trunc(dispatchTimeMax)));

    const shipping = parseJson(listing.shipping_json);
    const returnPolicy = parseJson(listing.return_policy_json);
    if (shipping) {
      parts.push(serializeNode("ShippingDetails", shipping));
    } else {
      warnings.push("No shipping details were captured from the source listing.");
    }
    if (returnPolicy) {
      parts.push(serializeNode("ReturnPolicy", returnPolicy));
    } else {
      warnings.push("No return policy was captured from the source listing.");
    }
  }

  const xml = `<?xml version="1.0" encoding="utf-8"?>
<${input.root} xmlns="urn:ebay:apis:eBLBaseComponents">
  <ErrorLanguage>en_US</ErrorLanguage>
  <WarningLevel>High</WarningLevel>
  <Item>
${parts.map((part) => "    " + part).join("\n")}
  </Item>
</${input.root}>`;

  return { xml, warnings };
}
