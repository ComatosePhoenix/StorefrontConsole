import { useCallback, useEffect, useMemo, useState } from "react";
import type {
  Account,
  BulkTransferResult,
  ListingDetail,
  ListingSummary,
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

export default function ListingsPage({ accounts, onAccountsChanged, notify }: Props) {
  const [listings, setListings] = useState<ListingSummary[]>([]);
  const [accountFilter, setAccountFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [selected, setSelected] = useState<ListingDetail | null>(null);
  const [opening, setOpening] = useState(false);
  const [composing, setComposing] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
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

  const selectedListings = useMemo(
    () => listings.filter((listing) => selectedIds.has(listing.id)),
    [listings, selectedIds],
  );

  const allSelectableSelected =
    selectableListings.length > 0 &&
    selectableListings.every((listing) => selectedIds.has(listing.id));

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

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setListings(
        await api.listings(
          accountFilter || undefined,
          query || undefined,
          statusFilter || undefined,
        ),
      );
    } catch (err) {
      notify({ kind: "error", text: (err as Error).message });
    } finally {
      setLoading(false);
    }
  }, [accountFilter, statusFilter, query, notify]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void load();
    }, 220);
    return () => clearTimeout(timer);
  }, [load]);

  // A new filter or search can hide previously selected rows, so start clean.
  useEffect(() => {
    setSelectedIds(new Set());
    setBulkResult(null);
  }, [accountFilter, statusFilter, query]);

  // Drop selections that became ended or disappeared after a reload.
  useEffect(() => {
    const eligible = new Set(
      listings
        .filter(
          (listing) => listing.status === "active" && Boolean(listing.ebayItemId),
        )
        .map((listing) => listing.id),
    );
    setSelectedIds((prev) => {
      const next = new Set([...prev].filter((id) => eligible.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [listings]);

  function toggleSelected(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAllSelectable() {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allSelectableSelected) {
        for (const listing of selectableListings) next.delete(listing.id);
      } else {
        for (const listing of selectableListings) next.add(listing.id);
      }
      return next;
    });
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
      setSelectedIds(new Set());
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
      for (const account of targets) {
        const result = await api.syncAccount(account.id);
        stored += result.stored;
        fetched += result.fetched;
        failed += result.failed.length;
      }
      notify({
        kind: failed ? "warn" : "success",
        text: `Downloaded ${stored} of ${fetched} listings${failed ? ` · ${failed} failed` : ""}.`,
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
      setSelected(await api.listing(id));
    } catch (err) {
      notify({ kind: "error", text: (err as Error).message });
    } finally {
      setOpening(false);
    }
  }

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
            onChange={(event) => setStatusFilter(event.target.value)}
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

          {selectedEnvironments.size > 1 ? (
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

              <button
                type="button"
                className="btn primary"
                onClick={() => void moveSelected()}
                disabled={bulkBusy || !targetAccount}
              >
                {bulkBusy
                  ? "Moving…"
                  : `Move ${selectedListings.length} listing${
                      selectedListings.length === 1 ? "" : "s"
                    }`}
              </button>
            </>
          )}

          <button
            type="button"
            className="btn ghost sm"
            onClick={() => setSelectedIds(new Set())}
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
                    aria-label="Select all active listings"
                    ref={(node) => {
                      if (node) {
                        node.indeterminate =
                          selectedListings.length > 0 && !allSelectableSelected;
                      }
                    }}
                  />
                </th>
                <th className="thumb-col" />
                <th>Listing</th>
                <th>Account</th>
                <th>SKU</th>
                <th className="num">Price</th>
                <th className="num">Qty</th>
                <th>Status</th>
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
                      checked={selectedIds.has(listing.id)}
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
                      onChange={() => toggleSelected(listing.id)}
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
      )}

      {opening ? <div className="overlay-loading">Opening listing…</div> : null}

      {bulkBusy ? (
        <div className="overlay-loading">
          Moving {selectedListings.length} listing
          {selectedListings.length === 1 ? "" : "s"}… this can take a minute.
        </div>
      ) : null}

      {selected ? (
        <ListingDetailDrawer
          key={selected.id}
          detail={selected}
          accounts={accounts}
          onClose={() => setSelected(null)}
          onDraftCreated={(draft) => setSelected(draft)}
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
            setSelected(draft);
          }}
          notify={notify}
        />
      ) : null}
    </div>
  );
}
