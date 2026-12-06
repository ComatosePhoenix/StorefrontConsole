import { useCallback, useEffect, useState } from "react";
import type { Account, AppConfig } from "../shared/types.ts";
import { api } from "./api.ts";
import AccountsPage from "./pages/AccountsPage.tsx";
import ListingsPage from "./pages/ListingsPage.tsx";
import TransfersPage from "./pages/TransfersPage.tsx";

type View = "listings" | "accounts" | "transfers";

const VIEW_META: Record<View, { label: string; title: string; subtitle: string }> = {
  listings: {
    label: "Listings",
    title: "Listings",
    subtitle: "Everything downloaded from your connected storefronts, in one place.",
  },
  accounts: {
    label: "Accounts",
    title: "Accounts",
    subtitle: "Connect eBay sellers, manage tokens and business policies.",
  },
  transfers: {
    label: "Transfers",
    title: "Transfer history",
    subtitle: "Every cross-account copy, with the exact eBay request and response.",
  },
};

type Banner = { kind: "info" | "success" | "error" | "warn"; text: string };

export default function App() {
  const [view, setView] = useState<View>("listings");
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [banner, setBanner] = useState<Banner | null>(null);
  const [loading, setLoading] = useState(true);
  const [authIssue, setAuthIssue] = useState(false);

  const refreshAccounts = useCallback(async () => {
    const next = await api.accounts();
    setAccounts(next);
    return next;
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [cfg, accs] = await Promise.all([api.config(), api.accounts()]);
        if (cancelled) return;
        setConfig(cfg);
        setAccounts(accs);
      } catch (err) {
        if (!cancelled) {
          setBanner({ kind: "error", text: (err as Error).message });
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const connected = params.get("connected");
    const authError = params.get("authError");
    const authWarning = params.get("authWarning");
    if (!connected && !authError && !authWarning) return;

    window.history.replaceState({}, "", window.location.pathname);

    if (authError) {
      setBanner({ kind: "error", text: `eBay connection failed: ${authError}` });
      setAuthIssue(true);
      setView("accounts");
      return;
    }

    if (authWarning) {
      setBanner({ kind: "warn", text: `eBay account connected with a warning: ${authWarning}` });
      setAuthIssue(true);
    } else {
      setBanner({ kind: "success", text: "eBay account connected. Syncing is ready to run." });
    }
    setView("accounts");
    refreshAccounts().catch((err: Error) =>
      setBanner({ kind: "error", text: err.message }),
    );
  }, [refreshAccounts]);

  const meta = VIEW_META[view];

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">
            <img src="/icon-192.png" alt="" />
          </div>
          <div>
            <div className="brand-name">Storefront</div>
            <div className="brand-sub">Console</div>
          </div>
        </div>

        <nav className="nav">
          {(Object.keys(VIEW_META) as View[]).map((key) => (
            <button
              key={key}
              type="button"
              className={`nav-item ${view === key ? "active" : ""}`}
              onClick={() => setView(key)}
            >
              <span className={`nav-dot ${key}`} />
              {VIEW_META[key].label}
              {key === "accounts" && accounts.length > 0 ? (
                <span className="nav-count">{accounts.length}</span>
              ) : null}
            </button>
          ))}
        </nav>

        <div className="sidebar-footer">
          <div className="env-line">
            <span className={`dot ${config?.configured ? "ok" : "bad"}`} />
            {config ? config.environment : "loading"}
          </div>
          <div className="muted small">
            {config?.configured ? "Keyset connected" : "Keyset missing"}
          </div>
        </div>
      </aside>

      <main className="main">
        <header className="topbar">
          <div>
            <h1>{meta.title}</h1>
            <p>{meta.subtitle}</p>
          </div>
          <div className="topbar-actions">
            <button
              type="button"
              className="btn ghost"
              onClick={() => {
                setLoading(true);
                refreshAccounts()
                  .then(() => setBanner({ kind: "success", text: "Accounts refreshed." }))
                  .catch((err: Error) => setBanner({ kind: "error", text: err.message }))
                  .finally(() => setLoading(false));
              }}
            >
              Refresh accounts
            </button>
          </div>
        </header>

        {banner ? (
          <div className={`banner ${banner.kind}`}>
            <span>{banner.text}</span>
            <button type="button" className="banner-close" onClick={() => setBanner(null)}>
              ×
            </button>
          </div>
        ) : null}

        {config && !config.configured ? (
          <div className="banner warn">
            eBay credentials are not configured. Copy <code>.env.example</code> to{" "}
            <code>.env</code>, add your sandbox Client ID, Client Secret and RuName, then
            restart the server.
          </div>
        ) : null}

        {loading && !config ? (
          <div className="page-loading">Loading console…</div>
        ) : view === "listings" ? (
          <ListingsPage
            accounts={accounts}
            onAccountsChanged={refreshAccounts}
            notify={setBanner}
          />
        ) : view === "accounts" ? (
          <AccountsPage
            accounts={accounts}
            config={config}
            onAccountsChanged={refreshAccounts}
            notify={setBanner}
            autoOpenDiagnostics={authIssue}
          />
        ) : (
          <TransfersPage accounts={accounts} />
        )}
      </main>
    </div>
  );
}
