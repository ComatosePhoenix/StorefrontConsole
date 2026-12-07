import { tradingUrl } from "./endpoints.ts";
import { ensureAccountToken } from "./oauth.ts";
import { parseActiveListPagination } from "./pagination.ts";
import { asArray, parseXml, textOf } from "./xml.ts";
import type { AccountRow } from "../model.ts";

export interface EbayError {
  code: string;
  shortMessage: string;
  longMessage: string;
  severity: string;
}

export interface TradingResult {
  ack: string;
  errors: EbayError[];
  xml: string;
  node: Record<string, unknown>;
}

export function isAckSuccess(ack: string): boolean {
  return ack === "Success" || ack === "Warning";
}

export function errorSummary(errors: EbayError[]): string {
  return errors
    .filter((e) => e.severity !== "Warning")
    .map((e) => `${e.code ? `[${e.code}] ` : ""}${e.longMessage || e.shortMessage}`)
    .join("; ");
}

export async function tradingCall(
  account: AccountRow,
  callName: string,
  body: string,
  compatibilityLevel = "1323",
): Promise<TradingResult> {
  const token = await ensureAccountToken(account);

  const res = await fetch(tradingUrl(account.environment), {
    method: "POST",
    headers: {
      "Content-Type": "text/xml",
      "X-EBAY-API-CALL-NAME": callName,
      "X-EBAY-API-SITEID": String(account.site_id ?? 0),
      "X-EBAY-API-COMPATIBILITY-LEVEL": compatibilityLevel,
      "X-EBAY-API-IAF-TOKEN": token,
    },
    body,
  });

  const xml = await res.text();

  if (!res.ok && !xml.includes("Response")) {
    throw new Error(`eBay Trading API returned HTTP ${res.status}: ${xml.slice(0, 400)}`);
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = parseXml(xml);
  } catch {
    throw new Error(`Could not parse eBay XML response: ${xml.slice(0, 400)}`);
  }

  const responseKey = Object.keys(parsed).find((key) => key.endsWith("Response"));
  const node = responseKey
    ? (parsed[responseKey] as Record<string, unknown>)
    : (parsed as Record<string, unknown>);

  const ack = String(node.Ack ?? "Failure");
  const errors: EbayError[] = asArray(node.Errors).map((raw) => {
    const err = raw as Record<string, unknown>;
    return {
      code: textOf(err.ErrorCode),
      shortMessage: textOf(err.ShortMessage),
      longMessage: textOf(err.LongMessage),
      severity: textOf(err.SeverityCode) || "Error",
    };
  });

  return { ack, errors, xml, node };
}

export async function getUser(account: AccountRow): Promise<{
  userId: string | null;
  email: string | null;
  feedbackScore: number | null;
}> {
  const body = `<?xml version="1.0" encoding="utf-8"?>
<GetUserRequest xmlns="urn:ebay:apis:eBLBaseComponents">
  <ErrorLanguage>en_US</ErrorLanguage>
  <WarningLevel>High</WarningLevel>
</GetUserRequest>`;

  const result = await tradingCall(account, "GetUser", body);
  if (!isAckSuccess(result.ack)) {
    throw new Error(`GetUser failed: ${errorSummary(result.errors) || result.ack}`);
  }
  const user = result.node.User as Record<string, unknown> | undefined;
  return {
    userId: user ? textOf(user.UserID) || null : null,
    email: user ? textOf(user.Email) || null : null,
    feedbackScore: user ? Number(textOf(user.FeedbackScore)) || null : null,
  };
}

export interface ActiveListingRef {
  itemId: string;
  title: string;
  sku: string | null;
}

export async function getMyeBaySellingActive(
  account: AccountRow,
  page: number,
  entriesPerPage = 200,
): Promise<{ items: ActiveListingRef[]; totalPages: number; totalEntries: number }> {
  const body = `<?xml version="1.0" encoding="utf-8"?>
<GetMyeBaySellingRequest xmlns="urn:ebay:apis:eBLBaseComponents">
  <ErrorLanguage>en_US</ErrorLanguage>
  <WarningLevel>High</WarningLevel>
  <ActiveList>
    <Include>true</Include>
    <Pagination>
      <EntriesPerPage>${entriesPerPage}</EntriesPerPage>
      <PageNumber>${page}</PageNumber>
    </Pagination>
  </ActiveList>
</GetMyeBaySellingRequest>`;

  const result = await tradingCall(account, "GetMyeBaySelling", body);
  if (!isAckSuccess(result.ack)) {
    throw new Error(`GetMyeBaySelling failed: ${errorSummary(result.errors) || result.ack}`);
  }

  const active = result.node.ActiveList as Record<string, unknown> | undefined;
  const itemArray = active?.ItemArray as Record<string, unknown> | undefined;
  const items = asArray(itemArray?.Item).map((raw) => {
    const item = raw as Record<string, unknown>;
    return {
      itemId: textOf(item.ItemID),
      title: textOf(item.Title),
      sku: textOf(item.SKU) || null,
    };
  });

  const { totalPages, totalEntries } = parseActiveListPagination(active);

  return { items, totalPages, totalEntries };
}

export interface TradingExchange extends TradingResult {
  /** The XML that was sent, kept for the diagnostics viewer. */
  requestXml: string;
}

function isAuctionListing(listingType: string | null): boolean {
  // eBay calls auctions "Chinese" in the Trading API; Dutch is auction-style too.
  return /auction|chinese|dutch/i.test(listingType ?? "");
}

function lifecycleEnvelope(callName: string, itemId: string, reason: string): string {
  return `<?xml version="1.0" encoding="utf-8"?>
<${callName}Request xmlns="urn:ebay:apis:eBLBaseComponents">
  <ErrorLanguage>en_US</ErrorLanguage>
  <WarningLevel>High</WarningLevel>
  <ItemID>${itemId.replace(/[^0-9]/g, "")}</ItemID>${reason}</${callName}Request>`;
}

/** Ends a live listing. Auctions use EndItem; fixed-price items use EndFixedPriceItem. */
export async function endListing(
  account: AccountRow,
  itemId: string,
  listingType: string | null,
): Promise<TradingExchange> {
  const callName = isAuctionListing(listingType) ? "EndItem" : "EndFixedPriceItem";
  const body = lifecycleEnvelope(
    callName,
    itemId,
    "\n  <EndingReason>NotAvailable</EndingReason>\n",
  );
  const response = await tradingCall(account, callName, body);
  return { ...response, requestXml: body };
}

/** Relists an ended listing. eBay returns a new ItemID for the new listing. */
export async function relistListing(
  account: AccountRow,
  itemId: string,
  listingType: string | null,
): Promise<TradingExchange> {
  const callName = isAuctionListing(listingType) ? "RelistItem" : "RelistFixedPriceItem";
  const body = lifecycleEnvelope(callName, itemId, "\n");
  const response = await tradingCall(account, callName, body);
  return { ...response, requestXml: body };
}

export async function getItem(
  account: AccountRow,
  itemId: string,
): Promise<{ item: Record<string, unknown>; xml: string }> {
  const body = `<?xml version="1.0" encoding="utf-8"?>
<GetItemRequest xmlns="urn:ebay:apis:eBLBaseComponents">
  <ErrorLanguage>en_US</ErrorLanguage>
  <WarningLevel>High</WarningLevel>
  <ItemID>${itemId.replace(/[^0-9]/g, "")}</ItemID>
  <DetailLevel>ReturnAll</DetailLevel>
  <IncludeItemSpecifics>true</IncludeItemSpecifics>
</GetItemRequest>`;

  const result = await tradingCall(account, "GetItem", body);
  if (!isAckSuccess(result.ack)) {
    throw new Error(`GetItem ${itemId} failed: ${errorSummary(result.errors) || result.ack}`);
  }
  const item = result.node.Item as Record<string, unknown> | undefined;
  if (!item) throw new Error(`GetItem ${itemId} returned no item`);
  return { item, xml: result.xml };
}
