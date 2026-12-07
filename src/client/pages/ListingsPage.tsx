import { useCallback, useEffect, useMemo, useState } from "react";
import type {
  Account,
  BulkTransferResult,
  ListingDetail,
  ListingSortKey,
  ListingStatus,
  ListingSummary,
  SortDirection,
} from "../../shared/types.ts";
import { api } from "../api.ts";
import { Badge, EmptyState, formatMoney } from "../components/ui.tsx";
import DraftComposer from "./DraftComposer.tsx";
import ListingDetailDrawer from "./ListingDetailDrawer.tsx";

interface Props {
  accounts: Account[];
  onAccountsChanged: () => Promise<Account[]>;
  notify: (banner: { kind: "info" | "success" | "error" | "warn"; text: string }) => void;
}

const PAGE_SIZE_OPTIONS = [25, 50, 100, 200];
const BULK_MOVE_LIMIT = 50;

export default function ListingsPage({ accounts, onAccountsChanged, notify }: Props) {
  const [listings, setListings] = useState<ListingSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [pageCount, setPageCount] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [sortKey, setSortKey] = useState<ListingSortKey>("updated");
  const [sortDir, setSortDir] = useState<SortDirection>("desc");
  const [accountFilter, setAccountFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState<ListingStatus | "">("");
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [selected, setSelected] = useState<Map<string, ListingSummary>>(new Map());
  const [selectedDetail, setSelectedDetail] = useState<ListingDetail | null>(null);
  const [opening, setOpening] = useState(false);
  const [composing, setComposing] = useState(false);
  const [bulkTargetId, setBulkTargetId] = useState("");
  const [bulkEndSource, setBulkEndSource] = useState(true);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkResult, setBulkResult] = useState<BulkTransferResult | null>(null);

  const accountNames = useMemo(() => {
    const map = new Map<string, string>();
    for (const account of accounts) {
      map.set(account.id, account.username ?? account.ebayUserId ?? account.id.slice(0, 8));
    }
    return map;
  }, [accounts]);

  const accountById = useMemo(
    () => new Map(accounts.map((account) => [account.id, account])),
    [accounts],
  );

  const selectableListings = useMemo(
    () =>
      listings.filter(
        (listing) => listing.status === "active" && Boolean(listing.ebayItemId),
      ),
    [listings],
  );

  const selectedListings = useMemo(() => [...selected.values()], [selected]);

  const allSelectableSelected =
    selectableListings.length > 0 &&
    selectableListings.every((listing) => selected.has(listing.id));

  const someSelectableSelected = selectableListings.some((listing) =>
    selected.has(listing.id),
  );

  const selectedSourceIds = useMemo(
    () => new Set(selectedListings.map((listing) => listing.accountId)),
    [selectedListings],
  );

  const selectedEnvironments = useMemo(() => {
    const environments = new Set<string>();
    for (const listing of selectedListings) {
      const account = accountById.get(listing.accountId);
      if (account) environments.add(account.environment);
    }
    return environments;
  }, [selectedListings, accountById]);

  const targetOptions = useMemo(() => {
    if (selectedListings.length === 0 || selectedEnvironments.size !== 1) return [];
    const environment = [...selectedEnvironments][0];
    return accounts.filter(
      (account) =>
        account.environment === environment && !selectedSourceIds.has(account.id),
    );
  }, [accounts, selectedEnvironments, selectedSourceIds, selectedListings.length]);

  const resolvedTargetId =
    targetOptions.find((account) => account.id === bulkTargetId)?.id ??
    targetOptions[0]?.id ??
    "";
  const targetAccount = targetOptions.find((account) => account.id === resolvedTargetId);
  const overBulkLimit = selectedListings.length > BULK_MOVE_LIMIT;

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await api.listings({
        accountId: accountFilter || undefined,
        query: query || undefined,
        status: statusFilter || undefined,
        sort: sortKey,
        direction: sortDir,
        page,
        pageSize,
      });
      setListings(result.items);
      setTotal(result.total);
      setPageCount(result.pageCount);
      if (result.page !== page) setPage(result.page);
    } catch (err) {
      notify({ kind: "error", text: (err as Error).message });
    } finally {
      setLoading(false);
    }
  }, [accountFilter, statusFilter, query, sortKey, sortDir, page, pageSize, notify]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void load();
    }, 220);
    return () => clearTimeout(timer);
  }, [load]);

  // A new filter, search or sort starts at the first page.
  useEffect(() => {
    setPage(1);
  }, [accountFilter, statusFilter, query, sortKey, sortDir, pageSize]);

  // A new filter or search can hide previously selected rows, so start clean.
  useEffect(() => {
    setSelected(new Map());
    setBulkResult(null);
  }, [accountFilter, statusFilter, query]);

  // Drop selections that became ended or disappeared after a reload.
  useEffect(() => {
    setSelected((prev) => {
      let changed = false;
      const next = new Map(prev);
      for (const listing of listings) {
        if (
          next.has(listing.id) &&
          (listing.status !== "active" || !listing.ebayItemId)
        ) {
          next.delete(listing.id);
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [listings]);

  function toggleSelected(listing: ListingSummary) {
    setSelected((prev) => {
      const next = new Map(prev);
      if (next.has(listing.id)) next.delete(listing.id);
      else next.set(listing.id, listing);
      return next;
    });
  }

  function toggleAllSelectable() {
    setSelected((prev) => {
      const next = new Map(prev);
      if (allSelectableSelected) {
        for (const listing of selectableListings) next.delete(listing.id);
      } else {
        for (const listing of selectableListings) next.set(listing.id, listing);
      }
      return next;
    });
  }

  function sortBy(key: ListingSortKey, defaultDirection: SortDirection) {
    if (sortKey === key) {
      setSortDir((current) => (current === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir(defaultDirection);
    }
  }

  function renderSortHeader(
    label: string,
    key: ListingSortKey,
    defaultDirection: SortDirection,
    className?: string,
  ) {
    const active = sortKey === key;
    return (
      <th
        className={className}
        aria-sort={active ? (sortDir === "asc" ? "ascending" : "descending") : "none"}
      >
        <button
          type="button"
          className={`th-sort${active ? " active" : ""}`}
          onClick={() => sortBy(key, defaultDirection)}
          title={`Sort by ${label.toLowerCase()}`}
        >
          <span>{label}</span>
          <span className="sort-indicator" aria-hidden="true">
            {active ? (sortDir === "asc" ? "▲" : "▼") : "↕"}
          </span>
        </button>
      </th>
    );
  }

  async function moveSelected() {
    if (!targetAccount) {
      notify({
        kind: "warn",
        text: "Choose a target account in the same eBay environment.",
      });
      return;
    }
    if (selectedListings.length === 0) return;
    if (overBulkLimit) {
      notify({
        kind: "warn",
        text: `Move at most ${BULK_MOVE_LIMIT} listings at a time. Clear some selections and try again.`,
      });
      return;
    }

    const count = selectedListings.length;
    const targetName =
      targetAccount.username ?? targetAccount.id.slice(0, 8);
    const ending = bulkEndSource
      ? "Each copy is created on the target and the original is ended on eBay."
      : "Each copy is created on the target and the original is left live.";
    if (
      !window.confirm(
        `Move ${count} listing${count === 1 ? "" : "s"} to ${targetName}?\n\n${ending}`,
      )
    ) {
      return;
    }

    setBulkBusy(true);
    setBulkResult(null);
    try {
      const result = await api.bulkTransfer({
        sourceListingIds: selectedListings.map((listing) => listing.id),
        targetAccountId: targetAccount.id,
        endSource: bulkEndSource,
      });
      setBulkResult(result);
      notify({
        kind: result.failed > 0 ? "warn" : "success",
        text: `${result.endSource ? "Moved" : "Copied"} ${result.succeeded} of ${
          result.total
        } listing${result.total === 1 ? "" : "s"}${
          result.failed > 0 ? ` · ${result.failed} failed` : ""
        }.`,
      });
      await load();
      setSelected(new Map());
      await onAccountsChanged();
    } catch (err) {
      notify({ kind: "error", text: (err as Error).message });
    } finally {
      setBulkBusy(false);
    }
  }

  async function sync() {
    const targets = accountFilter
      ? accounts.filter((account) => account.id === accountFilter)
      : accounts;
    if (targets.length === 0) {
      notify({ kind: "warn", text: "Connect an account before syncing." });
      return;
    }

    setSyncing(true);
    try {
      let stored = 0;
      let fetched = 0;
      let failed = 0;
      let truncated = false;
      for (const account of targets) {
        const result = await api.syncAccount(account.id);
        stored += result.stored;
        fetched += result.fetched;
        failed += result.failed.length;
        truncated ||= Boolean(result.truncated);
      }
      notify({
        kind: failed || truncated ? "warn" : "success",
        text:
          `Downloaded ${stored} of ${fetched} listings` +
          (failed ? ` · ${failed} failed` : "") +
          (truncated
            ? " · eBay returns at most 25,000 active listings per account; only those were downloaded."
            : "") +
          ".",
      });
      await onAccountsChanged();
      await load();
    } catch (err) {
      notify({ kind: "error", text: (err as Error).message });
    } finally {
      setSyncing(false);
    }
  }

  async function open(id: string) {
    setOpening(true);
    try {
      setSelectedDetail(await api.listing(id));
    } catch (err) {
      notify({ kind: "error", text: (err as Error).message });
    } finally {
      setOpening(false);
    }
  }

  const firstRow = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const lastRow = Math.min(page * pageSize, total);
  const moveDisabled = bulkBusy || !targetAccount || overBulkLimit;

  return (
    <div className="stack">
      <section className="toolbar">
        <label className="field inline">
          <span>Account</span>
          <select value={accountFilter} onChange={(event) => setAccountFilter(event.target.value)}>
            <option value="">All accounts</option>
            {accounts.map((account) => (
              <option key={account.id} value={account.id}>
                {account.username ?? account.id.slice(0, 8)}
              </option>
            ))}
          </select>
        </label>

        <label className="field inline">
          <span>Status</span>
          <select
            value={statusFilter}
            onChange={(event) =>
              setStatusFilter(event.target.value as ListingStatus | "")
            }
          >
            <option value="">All statuses</option>
            <option value="active">Active</option>
            <option value="draft">Drafts</option>
            <option value="ended">Ended</option>
          </select>
        </label>

        <label className="field inline grow">
          <span>Search</span>
          <input
            type="search"
            value={query}
            placeholder="Title, SKU or item id"
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>

        <button
          type="button"
          className="btn"
          onClick={() => setComposing(true)}
          disabled={accounts.length === 0}
        >
          New draft
        </button>
        <button type="button" className="btn primary" onClick={sync} disabled={syncing || accounts.length === 0}>
          {syncing ? "Syncing…" : accountFilter ? "Sync account" : "Sync all accounts"}
        </button>
        <button type="button" className="btn ghost" onClick={() => void load()} disabled={loading}>
          {loading ? "Loading…" : "Reload"}
        </button>
      </section>

      {selectedListings.length > 0 ? (
        <section className="bulk-bar">
          <span className="bulk-count">
            {selectedListings.length} selected
          </span>

          {overBulkLimit ? (
            <span className="text-warn small">
              Move at most {BULK_MOVE_LIMIT} listings at a time.
            </span>
          ) : selectedEnvironments.size > 1 ? (
            <span className="text-warn small">
              Select listings from one eBay environment at a time.
            </span>
          ) : targetOptions.length === 0 ? (
            <span className="text-warn small">
              Connect another account in the{" "}
              {[...selectedEnvironments][0] ?? "same"} environment to move these.
            </span>
          ) : (
            <>
              <label className="field inline">
                <span>Move to</span>
                <select
                  value={resolvedTargetId}
                  onChange={(event) => setBulkTargetId(event.target.value)}
                >
                  {targetOptions.map((account) => (
                    <option key={account.id} value={account.id}>
                      {account.username ?? account.id.slice(0, 8)} ({account.environment})
                    </option>
                  ))}
                </select>
              </label>

              <label className="check-row">
                <input
                  type="checkbox"
                  checked={bulkEndSource}
                  onChange={(event) => setBulkEndSource(event.target.checked)}
                />
                End originals on eBay
              </label>
            </>
          )}

          {selectedListings.length > 0 && targetAccount && !overBulkLimit ? (
            <button
              type="button"
              className="btn primary"
              onClick={() => void moveSelected()}
              disabled={moveDisabled}
            >
              {bulkBusy
                ? "Moving…"
                : `Move ${selectedListings.length} listing${
                    selectedListings.length === 1 ? "" : "s"
                  }`}
            </button>
          ) : null}

          <button
            type="button"
            className="btn ghost sm"
            onClick={() => setSelected(new Map())}
            disabled={bulkBusy}
          >
            Clear
          </button>
        </section>
      ) : null}

      {bulkResult ? (
        <section className="result">
          <div className="result-head">
            <Badge tone={bulkResult.failed > 0 ? "warn" : "good"}>
              {bulkResult.succeeded} {bulkResult.endSource ? "moved" : "copied"}
              {bulkResult.failed > 0 ? ` · ${bulkResult.failed} failed` : ""}
            </Badge>
            <span className="muted small">
              Target:{" "}
              {accountNames.get(bulkResult.targetAccountId) ??
                bulkResult.targetAccountId.slice(0, 8)}
            </span>
            <span className="spacer" />
            <button
              type="button"
              className="btn sm ghost"
              onClick={() => setBulkResult(null)}
            >
              Dismiss
            </button>
          </div>
          <ul className="bulk-result-list">
            {bulkResult.results.map((item) => (
              <li
                key={item.listingId}
                className={`bulk-result-item${item.status === "failed" ? " failed" : ""}`}
              >
                <Badge tone={item.status === "created" ? "good" : "bad"}>
                  {item.status === "created"
                    ? bulkResult.endSource
                      ? "moved"
                      : "copied"
                    : "failed"}
                </Badge>
                <div className="bulk-result-body">
                  <div className="listing-title">{item.title || item.listingId}</div>
                  <div className="muted small">
                    {item.status === "created"
                      ? `New eBay item ${item.newItemId ?? "(not returned)"}`
                      : item.error ?? "eBay did not create the listing."}
                  </div>
                  {item.warnings.length > 0 ? (
                    <ul className="warn-list">
                      {item.warnings.map((warning, index) => (
                        <li key={`${item.listingId}-warning-${index}`}>{warning}</li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {accounts.length === 0 ? (
        <EmptyState title="No accounts connected">
          Go to Accounts and connect an eBay seller, then download its listings.
        </EmptyState>
      ) : listings.length === 0 && !loading ? (
        <EmptyState
          title={
            statusFilter === "draft"
              ? "No drafts yet"
              : statusFilter
                ? "No listings match"
                : query
                  ? "No listings match"
                  : "No listings stored"
          }
        >
          {statusFilter === "draft" ? (
            <>
              Press <strong>New draft</strong> to create a local listing, or open an existing
              listing and choose <strong>Duplicate as draft</strong>.
            </>
          ) : (
            <>
              Press <strong>Sync</strong> to download active listings into the local database.
            </>
          )}
        </EmptyState>
      ) : (
        <>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th className="sel-col">
                    <input
                      type="checkbox"
                      className="row-check"
                      checked={allSelectableSelected}
                      disabled={selectableListings.length === 0}
                      onChange={toggleAllSelectable}
                      aria-label="Select all active listings on this page"
                      ref={(node) => {
                        if (node) {
                          node.indeterminate =
                            someSelectableSelected && !allSelectableSelected;
                        }
                      }}
                    />
                  </th>
                  <th className="thumb-col" />
                  {renderSortHeader("Listing", "title", "asc")}
                  {renderSortHeader("Account", "account", "asc")}
                  {renderSortHeader("SKU", "sku", "asc")}
                  {renderSortHeader("Price", "price", "asc", "num")}
                  {renderSortHeader("Qty", "quantity", "desc", "num")}
                  {renderSortHeader("Status", "status", "asc")}
                </tr>
              </thead>
              <tbody>
                {listings.map((listing) => (
                  <tr
                    key={listing.id}
                    className="clickable"
                    onClick={() => void open(listing.id)}
                  >
                    <td className="sel-col">
                      <input
                        type="checkbox"
                        className="row-check"
                        checked={selected.has(listing.id)}
                        disabled={listing.status !== "active" || !listing.ebayItemId}
                        title={
                          listing.status !== "active"
                            ? "Only active listings can be moved"
                            : !listing.ebayItemId
                              ? "This listing has no eBay item id"
                              : "Select for a bulk move"
                        }
                        aria-label={`Select ${listing.title || listing.id}`}
                        onClick={(event) => event.stopPropagation()}
                        onChange={() => toggleSelected(listing)}
                      />
                    </td>
                    <td className="thumb-col">
                      {listing.pictureUrl ? (
                        <img className="thumb" src={listing.pictureUrl} alt="" loading="lazy" />
                      ) : (
                        <div className="thumb thumb-empty">—</div>
                      )}
                    </td>
                    <td>
                      <div className="listing-title">{listing.title || "(untitled)"}</div>
                      <div className="muted small">
                        {listing.ebayItemId ?? "local"} · {listing.categoryName ?? listing.categoryId ?? "no category"}
                      </div>
                    </td>
                    <td>{accountNames.get(listing.accountId) ?? "—"}</td>
                    <td className="mono small">{listing.sku ?? "—"}</td>
                    <td className="num">{formatMoney(listing.price, listing.currency)}</td>
                    <td className="num">{listing.quantity}</td>
                    <td>
                      <Badge tone={listing.status === "active" ? "good" : listing.status === "ended" ? "neutral" : "warn"}>
                        {listing.status}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <section className="pager">
            <span className="muted small">
              {firstRow.toLocaleString()}–{lastRow.toLocaleString()} of{" "}
              {total.toLocaleString()}
            </span>
            <span className="spacer" />
            <label className="field inline">
              <span>Rows</span>
              <select
                value={pageSize}
                onChange={(event) => setPageSize(Number(event.target.value))}
              >
                {PAGE_SIZE_OPTIONS.map((size) => (
                  <option key={size} value={size}>
                    {size}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="btn sm ghost"
              onClick={() => setPage(1)}
              disabled={page <= 1}
            >
              First
            </button>
            <button
              type="button"
              className="btn sm ghost"
              onClick={() => setPage((current) => Math.max(1, current - 1))}
              disabled={page <= 1}
            >
              Prev
            </button>
            <span className="pager-page">
              Page {page.toLocaleString()} of {Math.max(1, pageCount).toLocaleString()}
            </span>
            <button
              type="button"
              className="btn sm ghost"
              onClick={() => setPage((current) => Math.min(pageCount, current + 1))}
              disabled={page >= pageCount}
            >
              Next
            </button>
            <button
              type="button"
              className="btn sm ghost"
              onClick={() => setPage(pageCount)}
              disabled={page >= pageCount}
            >
              Last
            </button>
          </section>
        </>
      )}

      {opening ? <div className="overlay-loading">Opening listing…</div> : null}

      {bulkBusy ? (
        <div className="overlay-loading">
          Moving {selectedListings.length} listing
          {selectedListings.length === 1 ? "" : "s"}… this can take a minute.
        </div>
      ) : null}

      {selectedDetail ? (
        <ListingDetailDrawer
          key={selectedDetail.id}
          detail={selectedDetail}
          accounts={accounts}
          onClose={() => setSelectedDetail(null)}
          onDraftCreated={(draft) => setSelectedDetail(draft)}
          onChanged={async () => {
            await load();
            await onAccountsChanged();
          }}
          notify={notify}
        />
      ) : null}

      {composing ? (
        <DraftComposer
          accounts={accounts}
          onClose={() => setComposing(false)}
          onCreated={(draft) => {
            void load();
            setSelectedDetail(draft);
          }}
          notify={notify}
        />
      ) : null}
    </div>
  );
}
