export type Environment = "sandbox" | "production";

export interface PolicySummary {
  id: string;
  name: string;
}

export interface AccountPolicies {
  fulfillment: PolicySummary[];
  payment: PolicySummary[];
  return: PolicySummary[];
  defaults: {
    fulfillmentPolicyId?: string;
    paymentPolicyId?: string;
    returnPolicyId?: string;
  };
}

export interface Account {
  id: string;
  environment: Environment;
  ebayUserId: string | null;
  username: string | null;
  marketplaceId: string;
  siteId: number;
  businessPoliciesEnabled: boolean;
  policies: AccountPolicies | null;
  accessTokenExpiresAt: number | null;
  refreshTokenExpiresAt: number | null;
  tokenValid: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface ItemSpecific {
  name: string;
  values: string[];
}

export type ListingStatus = "active" | "ended" | "draft";

export type SortDirection = "asc" | "desc";

export type ListingSortKey =
  | "updated"
  | "price"
  | "title"
  | "sku"
  | "quantity"
  | "status"
  | "account";

export interface ListingQuery {
  accountId?: string;
  query?: string;
  status?: ListingStatus;
  sort?: ListingSortKey;
  direction?: SortDirection;
  page?: number;
  pageSize?: number;
}

export interface ListingSummary {
  id: string;
  accountId: string;
  ebayItemId: string | null;
  sku: string | null;
  title: string;
  price: number | null;
  currency: string | null;
  quantity: number;
  quantitySold: number;
  categoryId: string | null;
  categoryName: string | null;
  conditionId: string | null;
  pictureUrl: string | null;
  status: ListingStatus;
  sourceTransferId: string | null;
  lastSyncedAt: number | null;
  updatedAt: number;
}

export interface ListingPage {
  items: ListingSummary[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
}

export interface ListingDetail extends ListingSummary {
  subtitle: string | null;
  description: string;
  conditionDescription: string | null;
  listingType: string | null;
  listingDuration: string | null;
  country: string | null;
  postalCode: string | null;
  location: string | null;
  dispatchTimeMax: number | null;
  itemSpecifics: ItemSpecific[];
  pictures: string[];
  shipping: unknown;
  returnPolicy: unknown;
  rawItem: unknown;
}

export type TransferStatus = "verified" | "created" | "failed";

export interface Transfer {
  id: string;
  sourceListingId: string;
  sourceAccountId: string;
  targetAccountId: string;
  sourceAccountName: string | null;
  targetAccountName: string | null;
  status: TransferStatus;
  newItemId: string | null;
  error: string | null;
  warnings: string[];
  createdAt: number;
  finishedAt: number | null;
}

export interface TransferPage {
  items: Transfer[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
}

export interface TransferOverrides {
  title?: string;
  description?: string;
  price?: number;
  quantity?: number;
  categoryId?: string;
  sku?: string;
  dispatchTimeMax?: number;
  listingDuration?: string;
}

/**
 * Fields accepted when creating or saving a local draft. A draft has no eBay
 * item id yet, so every field is optional except the owning account.
 */
export interface DraftInput {
  accountId: string;
  title?: string;
  description?: string;
  price?: number | null;
  quantity?: number;
  categoryId?: string | null;
  categoryName?: string | null;
  sku?: string | null;
  conditionId?: string | null;
  conditionDescription?: string | null;
  listingDuration?: string | null;
  dispatchTimeMax?: number | null;
  country?: string | null;
  postalCode?: string | null;
  location?: string | null;
  pictures?: string[];
  itemSpecifics?: ItemSpecific[];
  shippingService?: string | null;
  shippingCost?: number | null;
  returnsAccepted?: boolean | null;
  returnsWithin?: string | null;
  returnShippingPaidBy?: string | null;
}

/** Patch for an existing draft; the owning account cannot be changed. */
export type DraftUpdate = Partial<Omit<DraftInput, "accountId">>;

export type ImageMode = "reuse" | "rehost";

export interface TransferRequest {
  sourceListingId: string;
  targetAccountId: string;
  overrides?: TransferOverrides;
  imageMode?: ImageMode;
  /** End the source listing on eBay after the copy is created. Defaults to true. */
  endSource?: boolean;
}

export interface BulkTransferRequest {
  sourceListingIds: string[];
  targetAccountId: string;
  imageMode?: ImageMode;
  /** End each source listing on eBay after its copy is created. Defaults to true. */
  endSource?: boolean;
}

export interface BulkTransferItemResult {
  listingId: string;
  sourceAccountId: string;
  title: string;
  status: "created" | "failed";
  newItemId: string | null;
  transferId: string | null;
  error: string | null;
  warnings: string[];
}

export interface BulkTransferResult {
  targetAccountId: string;
  targetAccountName: string | null;
  endSource: boolean;
  total: number;
  succeeded: number;
  failed: number;
  results: BulkTransferItemResult[];
}

export interface AppConfig {
  environment: Environment;
  configured: boolean;
  clientId: string | null;
  ruName: string | null;
  scopes: string[];
  publicBaseUrl: string;
  appUrl: string;
}

export type TunnelState = "stopped" | "starting" | "running" | "error";

export interface TunnelStatus {
  state: TunnelState;
  /** Whether the bundled/system cloudflared helper could be found. */
  available: boolean;
  url: string | null;
  callbackUrl: string | null;
  startedAt: number | null;
  error: string | null;
  /** Recent cloudflared output, for diagnosing a tunnel that will not start. */
  log: string[];
}

export interface AuthEvent {
  id: string;
  kind: string;
  message: string;
  detail: string | null;
  createdAt: number;
}

export interface SyncResult {
  accountId: string;
  fetched: number;
  stored: number;
  failed: { itemId: string; message: string }[];
  /** Active listings eBay reported, which can exceed what was downloaded. */
  totalAvailable?: number;
  /** True when eBay's 25,000-item My eBay Selling cap was reached. */
  truncated?: boolean;
}

export interface TransferResult {
  transfer: Transfer;
  ack: string;
  success: boolean;
  errors: { code: string; message: string; severity: string }[];
  warnings: string[];
  requestXml: string;
  responseXml: string;
}

export interface ReviseResult {
  ack: string;
  success: boolean;
  errors: { code: string; message: string; severity: string }[];
  warnings: string[];
  requestXml: string;
  responseXml: string;
  /** The locally stored listing after the change was applied. */
  listing: ListingDetail;
}

/** Result of ending, relisting, or otherwise changing a listing's lifecycle. */
export interface ListingActionResult {
  ack: string;
  success: boolean;
  errors: { code: string; message: string; severity: string }[];
  warnings: string[];
  requestXml: string;
  responseXml: string;
  /** The locally stored listing after the change. Relisting returns the new item. */
  listing: ListingDetail;
}
