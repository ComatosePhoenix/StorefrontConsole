import { useEffect, useMemo, useState } from "react";
import type { Account, Transfer } from "../../shared/types.ts";
import { api } from "../api.ts";
import { Badge, EmptyState, formatDate } from "../components/ui.tsx";

export default function TransfersPage({ accounts }: { accounts: Account[] }) {
  const [transfers, setTransfers] = useState<Transfer[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const names = useMemo(() => {
    const map = new Map<string, string>();
    for (const account of accounts) {
      map.set(account.id, account.username ?? account.id.slice(0, 8));
    }
    return map;
  }, [accounts]);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      setTransfers(await api.transfers());
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  return (
    <div className="stack">
      <section className="toolbar">
        <div className="muted small">
          {transfers.length} transfer{transfers.length === 1 ? "" : "s"} recorded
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
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>When</th>
                <th>From → To</th>
                <th>Status</th>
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
      )}
    </div>
  );
}
