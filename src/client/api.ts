import type {
  Account,
  AccountPolicies,
  AppConfig,
  AuthEvent,
  BulkTransferRequest,
  BulkTransferResult,
  DraftInput,
  DraftUpdate,
  ListingActionResult,
  ListingDetail,
  ListingPage,
  ListingQuery,
  ReviseResult,
  SyncResult,
  TransferOverrides,
  TransferPage,
  TransferRequest,
  TransferResult,
  TunnelStatus,
} from "../shared/types.ts";

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: {
      "content-type": "application/json",
      ...(init?.headers ?? {}),
    },
  });

  const text = await res.text();
  let body: unknown = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
  }

  if (!res.ok) {
    const message =
      body && typeof body === "object" && "error" in body
        ? String((body as { error: unknown }).error)
        : `${res.status} ${res.statusText}`;
    throw new Error(message);
  }

  return body as T;
}

export const api = {
  config: () => request<AppConfig>("/api/config"),
  accounts: () => request<Account[]>("/api/accounts"),
  connect: () => request<{ url: string }>("/api/accounts/connect", { method: "POST" }),
  tunnel: () => request<TunnelStatus>("/api/tunnel"),
  startTunnel: () => request<TunnelStatus>("/api/tunnel/start", { method: "POST" }),
  stopTunnel: () => request<TunnelStatus>("/api/tunnel/stop", { method: "POST" }),
  authEvents: () => request<AuthEvent[]>("/api/auth/events"),
  clearAuthEvents: () =>
    request<{ ok: boolean }>("/api/auth/events", { method: "DELETE" }),
  deleteAccount: (id: string) =>
    request<{ ok: boolean }>(`/api/accounts/${id}`, { method: "DELETE" }),
  updateAccount: (
    id: string,
    patch: {
      businessPoliciesEnabled?: boolean;
      defaults?: {
        fulfillmentPolicyId?: string;
        paymentPolicyId?: string;
        returnPolicyId?: string;
      };
    },
  ) =>
    request<Account>(`/api/accounts/${id}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),
  syncAccount: (id: string) =>
    request<SyncResult>(`/api/accounts/${id}/sync`, { method: "POST" }),
  syncAll: () => request<SyncResult[]>("/api/accounts/sync-all", { method: "POST" }),
  fetchPolicies: (id: string) =>
    request<AccountPolicies>(`/api/accounts/${id}/policies`, { method: "POST" }),

  listings: (query: ListingQuery = {}) => {
    const params = new URLSearchParams();
    if (query.accountId) params.set("accountId", query.accountId);
    if (query.query) params.set("q", query.query);
    if (query.status) params.set("status", query.status);
    if (query.sort) params.set("sort", query.sort);
    if (query.direction) params.set("direction", query.direction);
    if (query.page) params.set("page", String(query.page));
    if (query.pageSize) params.set("pageSize", String(query.pageSize));
    const suffix = params.toString() ? `?${params.toString()}` : "";
    return request<ListingPage>(`/api/listings${suffix}`);
  },
  listing: (id: string) => request<ListingDetail>(`/api/listings/${id}`),
  createDraft: (input: DraftInput) =>
    request<ListingDetail>("/api/listings/drafts", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  duplicateAsDraft: (id: string) =>
    request<ListingDetail>(`/api/listings/${id}/duplicate`, { method: "POST" }),
  updateDraft: (id: string, patch: DraftUpdate) =>
    request<ListingDetail>(`/api/listings/${id}/draft`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),
  publishDraft: (id: string) =>
    request<ListingActionResult>(`/api/listings/${id}/publish`, {
      method: "POST",
      body: JSON.stringify({}),
    }),
  reviseListing: (id: string, overrides: TransferOverrides) =>
    request<ReviseResult>(`/api/listings/${id}/revise`, {
      method: "POST",
      body: JSON.stringify({ overrides }),
    }),
  deactivateListing: (id: string) =>
    request<ListingActionResult>(`/api/listings/${id}/deactivate`, { method: "POST" }),
  activateListing: (id: string) =>
    request<ListingActionResult>(`/api/listings/${id}/activate`, { method: "POST" }),
  deleteListing: (id: string, endOnEbay = true) =>
    request<{ ok: boolean; ended: boolean }>(
      `/api/listings/${id}?endOnEbay=${endOnEbay ? "true" : "false"}`,
      { method: "DELETE" },
    ),

  transfers: (query: {
    page?: number;
    pageSize?: number;
    sort?: "when" | "status";
    direction?: "asc" | "desc";
  } = {}) => {
    const params = new URLSearchParams();
    if (query.page) params.set("page", String(query.page));
    if (query.pageSize) params.set("pageSize", String(query.pageSize));
    if (query.sort) params.set("sort", query.sort);
    if (query.direction) params.set("direction", query.direction);
    const suffix = params.toString() ? `?${params.toString()}` : "";
    return request<TransferPage>(`/api/transfers${suffix}`);
  },
  verify: (body: TransferRequest) =>
    request<TransferResult>("/api/transfers/verify", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  createTransfer: (body: TransferRequest) =>
    request<TransferResult>("/api/transfers/create", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  bulkTransfer: (body: BulkTransferRequest) =>
    request<BulkTransferResult>("/api/transfers/bulk", {
      method: "POST",
      body: JSON.stringify(body),
    }),
};
