import type {
  Account,
  AccountPolicies,
  Environment,
  ItemSpecific,
  ListingDetail,
  ListingStatus,
  ListingSummary,
  Transfer,
} from "../shared/types.ts";

export interface AccountRow {
  id: string;
  environment: Environment;
  ebay_user_id: string | null;
  username: string | null;
  marketplace_id: string;
  site_id: number;
  access_token: string | null;
  refresh_token: string | null;
  access_token_expires_at: number | null;
  refresh_token_expires_at: number | null;
  scopes: string | null;
  business_policies_enabled: number;
  policies_json: string | null;
  created_at: number;
  updated_at: number;
}

export interface ListingRow {
  id: string;
  account_id: string;
  ebay_item_id: string | null;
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
  item_specifics_json: string;
  pictures_json: string;
  shipping_json: string | null;
  return_policy_json: string | null;
  raw_item_json: string | null;
  raw_xml: string | null;
  status: ListingStatus;
  source_transfer_id: string | null;
  last_synced_at: number | null;
  created_at: number;
  updated_at: number;
}

export interface TransferRow {
  id: string;
  source_listing_id: string;
  source_account_id: string;
  target_account_id: string;
  status: string;
  new_item_id: string | null;
  error: string | null;
  warnings_json: string;
  request_xml: string | null;
  response_xml: string | null;
  created_at: number;
  finished_at: number | null;
}

function parseJson<T>(value: string | null | undefined, fallback: T): T {
  if (!value) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

export function parsePolicies(value: string | null): AccountPolicies | null {
  if (!value) return null;
  const parsed = parseJson<AccountPolicies | null>(value, null);
  if (!parsed) return null;
  return {
    fulfillment: parsed.fulfillment ?? [],
    payment: parsed.payment ?? [],
    return: parsed.return ?? [],
    defaults: parsed.defaults ?? {},
  };
}

export function rowToAccount(row: AccountRow): Account {
  const now = Date.now();
  const hasValidAccess =
    Boolean(row.access_token) &&
    Boolean(row.access_token_expires_at) &&
    (row.access_token_expires_at as number) > now + 30_000;
  const hasRefresh =
    Boolean(row.refresh_token) &&
    (!row.refresh_token_expires_at || row.refresh_token_expires_at > now);

  return {
    id: row.id,
    environment: row.environment,
    ebayUserId: row.ebay_user_id,
    username: row.username,
    marketplaceId: row.marketplace_id,
    siteId: row.site_id,
    businessPoliciesEnabled: Boolean(row.business_policies_enabled),
    policies: parsePolicies(row.policies_json),
    accessTokenExpiresAt: row.access_token_expires_at,
    refreshTokenExpiresAt: row.refresh_token_expires_at,
    tokenValid: hasValidAccess || hasRefresh,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function rowToSummary(row: ListingRow): ListingSummary {
  const pictures = parseJson<string[]>(row.pictures_json, []);
  return {
    id: row.id,
    accountId: row.account_id,
    ebayItemId: row.ebay_item_id,
    sku: row.sku,
    title: row.title,
    price: row.price,
    currency: row.currency,
    quantity: row.quantity,
    quantitySold: row.quantity_sold,
    categoryId: row.category_id,
    categoryName: row.category_name,
    conditionId: row.condition_id,
    pictureUrl: pictures[0] ?? null,
    status: row.status,
    sourceTransferId: row.source_transfer_id,
    lastSyncedAt: row.last_synced_at,
    updatedAt: row.updated_at,
  };
}

export function rowToDetail(row: ListingRow): ListingDetail {
  return {
    ...rowToSummary(row),
    subtitle: row.subtitle,
    description: row.description,
    conditionDescription: row.condition_description,
    listingType: row.listing_type,
    listingDuration: row.listing_duration,
    country: row.country,
    postalCode: row.postal_code,
    location: row.location,
    dispatchTimeMax: row.dispatch_time_max,
    itemSpecifics: parseJson<ItemSpecific[]>(row.item_specifics_json, []),
    pictures: parseJson<string[]>(row.pictures_json, []),
    shipping: parseJson<unknown>(row.shipping_json, null),
    returnPolicy: parseJson<unknown>(row.return_policy_json, null),
    rawItem: parseJson<unknown>(row.raw_item_json, null),
  };
}

export function rowToTransfer(
  row: TransferRow,
  sourceName: string | null = null,
  targetName: string | null = null,
): Transfer {
  return {
    id: row.id,
    sourceListingId: row.source_listing_id,
    sourceAccountId: row.source_account_id,
    targetAccountId: row.target_account_id,
    sourceAccountName: sourceName,
    targetAccountName: targetName,
    status: (row.status as Transfer["status"]) ?? "failed",
    newItemId: row.new_item_id,
    error: row.error,
    warnings: parseJson<string[]>(row.warnings_json, []),
    createdAt: row.created_at,
    finishedAt: row.finished_at,
  };
}
