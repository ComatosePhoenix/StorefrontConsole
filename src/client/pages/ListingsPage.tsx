import { useCallback, useEffect, useMemo, useState } from "react";
import type { Account, ListingDetail, ListingSummary } from "../../shared/types.ts";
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

  const accountNames = useMemo(() => {
    const map = new Map<string, string>();
    for (const account of accounts) {
      map.set(account.id, account.username ?? account.ebayUserId ?? account.id.slice(0, 8));
    }
    return map;
  }, [accounts]);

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
