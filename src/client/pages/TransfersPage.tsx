import { useCallback, useEffect, useMemo, useState } from "react";
import type { Account, SortDirection, Transfer } from "../../shared/types.ts";
import { api } from "../api.ts";
import { Badge, EmptyState, formatDate } from "../components/ui.tsx";

const PAGE_SIZE_OPTIONS = [25, 50, 100, 200];

export default function TransfersPage({ accounts }: { accounts: Account[] }) {
  const [transfers, setTransfers] = useState<Transfer[]>([]);
  const [total, setTotal] = useState(0);
  const [pageCount, setPageCount] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [sortKey, setSortKey] = useState<"when" | "status">("when");
  const [sortDir, setSortDir] = useState<SortDirection>("desc");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const names = useMemo(() => {
    const map = new Map<string, string>();
    for (const account of accounts) {
      map.set(account.id, account.username ?? account.id.slice(0, 8));
    }
    return map;
  }, [accounts]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await api.transfers({
        page,
        pageSize,
        sort: sortKey,
        direction: sortDir,
      });
      setTransfers(result.items);
      setTotal(result.total);
      setPageCount(result.pageCount);
      if (result.page !== page) setPage(result.page);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [page, pageSize, sortKey, sortDir]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    setPage(1);
  }, [pageSize, sortKey, sortDir]);

  function sortBy(key: "when" | "status", defaultDirection: SortDirection) {
    if (sortKey === key) {
      setSortDir((current) => (current === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir(defaultDirection);
    }
  }

  function renderSortHeader(
    label: string,
    key: "when" | "status",
    defaultDirection: SortDirection,
  ) {
    const active = sortKey === key;
    return (
      <th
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

  const firstRow = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const lastRow = Math.min(page * pageSize, total);

  return (
    <div className="stack">
      <section className="toolbar">
        <div className="muted small">
          {total} transfer{total === 1 ? "" : "s"} recorded
        </div>
        <div className="spacer" />
        <button type="button" className="btn ghost" onClick={() => void load()} disabled={loading}>
          {loading ? "Loading…" : "Reload"}
        </button>
      </section>

      {error ? <div className="banner error">{error}</div> : null}

      {transfers.length === 0 && !loading ? (
        <EmptyState title="No transfers yet">
          Open a listing and use “Create on target” to copy it to another account.
        </EmptyState>
      ) : (
        <>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  {renderSortHeader("When", "when", "desc")}
                  <th>From → To</th>
                  {renderSortHeader("Status", "status", "asc")}
                  <th>New item</th>
                  <th>Detail</th>
                </tr>
              </thead>
              <tbody>
                {transfers.map((transfer) => (
                  <tr key={transfer.id}>
                    <td className="nowrap">{formatDate(transfer.createdAt)}</td>
                    <td>
                      {transfer.sourceAccountName ?? names.get(transfer.sourceAccountId) ?? "—"}
                      <span className="muted"> → </span>
                      {transfer.targetAccountName ?? names.get(transfer.targetAccountId) ?? "—"}
                    </td>
                    <td>
                      <Badge
                        tone={
                          transfer.status === "created"
                            ? "good"
                            : transfer.status === "verified"
                              ? "info"
                              : "bad"
                        }
                      >
                        {transfer.status}
                      </Badge>
                    </td>
                    <td className="mono small">{transfer.newItemId ?? "—"}</td>
                    <td className="small">
                      {transfer.error ? (
                        <span className="text-bad">{transfer.error}</span>
                      ) : transfer.warnings.length > 0 ? (
                        <span className="text-warn">{transfer.warnings[0]}</span>
                      ) : (
                        <span className="muted">ok</span>
                      )}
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
    </div>
  );
}
