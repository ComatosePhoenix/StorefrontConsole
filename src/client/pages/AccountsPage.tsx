import { useCallback, useEffect, useRef, useState } from "react";
import type {
  Account,
  AppConfig,
  AuthEvent,
  PolicySummary,
  TunnelStatus,
} from "../../shared/types.ts";
import { api } from "../api.ts";
import { Badge, EmptyState, formatDate } from "../components/ui.tsx";

interface Props {
  accounts: Account[];
  config: AppConfig | null;
  onAccountsChanged: () => Promise<Account[]>;
  notify: (banner: { kind: "info" | "success" | "error" | "warn"; text: string }) => void;
  autoOpenDiagnostics?: boolean;
}

export default function AccountsPage({
  accounts,
  config,
  onAccountsChanged,
  notify,
  autoOpenDiagnostics = false,
}: Props) {
  const [busy, setBusy] = useState<string | null>(null);
  const [waiting, setWaiting] = useState(false);
  const knownIds = useRef<Set<string>>(new Set());
  const [tunnel, setTunnel] = useState<TunnelStatus | null>(null);
  const [tunnelBusy, setTunnelBusy] = useState(false);

  const loadTunnel = useCallback(async () => {
    try {
      setTunnel(await api.tunnel());
    } catch {
      // The server may be restarting; keep the last known state.
    }
  }, []);

  useEffect(() => {
    void loadTunnel();
  }, [loadTunnel]);

  const tunnelState = tunnel?.state;

  // Poll quickly while the URL is being published, then slowly to notice a
  // tunnel that Cloudflare has torn down.
  useEffect(() => {
    if (tunnelState !== "starting" && tunnelState !== "running") return;
    const interval = window.setInterval(
      () => void loadTunnel(),
      tunnelState === "starting" ? 1500 : 8000,
    );
    return () => window.clearInterval(interval);
  }, [tunnelState, loadTunnel]);

  async function startTunnel() {
    setTunnelBusy(true);
    try {
      setTunnel(await api.startTunnel());
      notify({ kind: "info", text: "Starting the sign-in tunnel. This can take a few seconds." });
    } catch (err) {
      notify({ kind: "error", text: (err as Error).message });
      await loadTunnel();
    } finally {
      setTunnelBusy(false);
    }
  }

  async function stopTunnel() {
    setTunnelBusy(true);
    try {
      setTunnel(await api.stopTunnel());
      notify({ kind: "info", text: "Sign-in tunnel stopped." });
    } catch (err) {
      notify({ kind: "error", text: (err as Error).message });
    } finally {
      setTunnelBusy(false);
    }
  }

  const tunnelUrl = tunnel?.state === "running" ? tunnel.url : null;
  const callbackBase = tunnelUrl ?? config?.publicBaseUrl ?? null;
  const callbackIsHttps = Boolean(callbackBase && callbackBase.startsWith("https://"));

  // While an authorization is in flight in another tab, poll for the new account.
  useEffect(() => {
    if (!waiting) return;
    let cancelled = false;

    const check = async () => {
      try {
        const next = await onAccountsChanged();
        if (cancelled) return;
        if (next.some((account) => !knownIds.current.has(account.id))) {
          setWaiting(false);
          notify({ kind: "success", text: "eBay account connected." });
        }
      } catch {
        // The server may be restarting; the next tick will retry.
      }
    };

    const interval = window.setInterval(() => void check(), 3000);
    const timeout = window.setTimeout(() => {
      setWaiting(false);
      notify({
        kind: "warn",
        text: "Still waiting for eBay. If the other tab shows an error, open “Connection diagnostics” below.",
      });
    }, 5 * 60_000);

    return () => {
      cancelled = true;
      window.clearInterval(interval);
      window.clearTimeout(timeout);
    };
  }, [waiting, onAccountsChanged, notify]);

  async function connect() {
    setBusy("connect");
    try {
      const { url } = await api.connect();
      knownIds.current = new Set(accounts.map((account) => account.id));

      const win = window.open(url, "_blank");
      if (!win) {
        // Popup blocked: fall back to this tab. The server then redirects back here.
        window.location.assign(url);
        return;
      }
      try {
        win.opener = null;
      } catch {
        // Cross-origin handles can refuse; the new tab is still independent.
      }

      setWaiting(true);
      notify({
        kind: "info",
        text: "Finish signing in to eBay in the new tab. This page updates automatically.",
      });
    } catch (err) {
      notify({ kind: "error", text: (err as Error).message });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="stack">
      <SignInTunnel
        tunnel={tunnel}
        config={config}
        busy={tunnelBusy}
        onStart={startTunnel}
        onStop={stopTunnel}
        onRetry={loadTunnel}
      />

      <section className="panel connect-panel">
        <div>
          <h2>Connect an eBay seller</h2>
          <p className="muted">
            eBay uses OAuth. You will sign in to the seller account and approve read/write
            access. Tokens are stored encrypted on this machine.
          </p>
          <p className="muted small">
            Callback URL: <code>{callbackBase ?? "…"}/api/auth/callback</code> ·
            RuName: <code>{config?.ruName ?? "—"}</code> · Scopes:{" "}
            {config?.scopes.length ?? 0}
          </p>
          <p className="muted small">
            After you approve access, eBay returns you to{" "}
            <code>{config?.appUrl ?? "…"}</code> (or the address you started from).
            If eBay lands anywhere else, the RuName Auth Accepted URL no longer
            matches the callback URL above — update it in the developer portal and
            try again.
          </p>
          {!callbackIsHttps ? (
            <p className="text-warn small">
              eBay requires an HTTPS callback. Start the sign-in tunnel above, then
              set the RuName Auth Accepted URL to the callback shown there. You can
              stop the tunnel once your accounts are connected.
            </p>
          ) : null}
        </div>
        <div className="connect-actions">
          <button
            type="button"
            className="btn primary"
            onClick={connect}
            disabled={
              !config?.configured || !callbackIsHttps || busy === "connect" || waiting
            }
            title={
              !config?.configured
                ? "Add your eBay keys to .env first"
                : !callbackIsHttps
                  ? "Start the sign-in tunnel to get an HTTPS callback"
                  : undefined
            }
          >
            {busy === "connect" ? "Opening eBay…" : waiting ? "Waiting for eBay…" : "Connect account"}
          </button>
          {waiting ? (
            <button type="button" className="btn ghost sm" onClick={() => setWaiting(false)}>
              Stop waiting
            </button>
          ) : null}
        </div>
      </section>

      {waiting ? (
        <div className="banner info">
          <span>
            Waiting for the eBay tab to finish. If the tab closed, start the connection
            again.
          </span>
        </div>
      ) : null}

      <DiagnosticsPanel autoOpen={autoOpenDiagnostics} />

      {accounts.length === 0 ? (
        <EmptyState title="No accounts connected yet">
          Connect your first eBay seller above. Start in sandbox and use a sandbox test
          user so nothing touches live listings.
        </EmptyState>
      ) : (
        <div className="grid">
          {accounts.map((account) => (
            <AccountCard
              key={account.id}
              account={account}
              onAccountsChanged={onAccountsChanged}
              notify={notify}
              busy={busy}
              setBusy={setBusy}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function SignInTunnel({
  tunnel,
  config,
  busy,
  onStart,
  onStop,
  onRetry,
}: {
  tunnel: TunnelStatus | null;
  config: AppConfig | null;
  busy: boolean;
  onStart: () => Promise<void>;
  onStop: () => Promise<void>;
  onRetry: () => Promise<void>;
}) {
  const state = tunnel?.state ?? "stopped";
  const running = state === "running" && Boolean(tunnel?.url);
  const starting = state === "starting";
  const errored = state === "error";
  const available = tunnel?.available ?? true;

  const tone = running ? "good" : starting ? "warn" : errored ? "bad" : "neutral";

  return (
    <section className={`panel tunnel-panel${running ? " is-running" : ""}`}>
      <div className="tunnel-head">
        <div>
          <h2>
            Sign-in tunnel <Badge tone={tone}>{running ? "active" : state}</Badge>
          </h2>
          <p className="muted">
            eBay only accepts an HTTPS callback. Start a temporary tunnel while you add
            accounts, copy its callback into your RuName, then stop it when you are done.
          </p>
        </div>
        <div className="connect-actions">
          {running || starting ? (
            <button type="button" className="btn" onClick={() => void onStop()} disabled={busy}>
              {busy ? "Stopping…" : "Stop tunnel"}
            </button>
          ) : (
            <button
              type="button"
              className="btn primary"
              onClick={() => void onStart()}
              disabled={busy || !available || starting}
              title={!available ? "The tunnel helper is not installed" : undefined}
            >
              {busy ? "Starting…" : errored ? "Start again" : "Start tunnel"}
            </button>
          )}
          <button
            type="button"
            className="btn ghost sm"
            onClick={() => void onRetry()}
            disabled={busy}
          >
            Refresh
          </button>
        </div>
      </div>

      {!available ? (
        <div className="banner warn">
          <span>
            The tunnel helper is not installed. The packaged app includes it; in
            development run <code>npm run tunnel:setup</code>.
          </span>
        </div>
      ) : null}

      {starting ? (
        <div className="banner info">
          <span>Contacting Cloudflare… the public URL appears here as soon as it is ready.</span>
        </div>
      ) : null}

      {errored && tunnel?.error ? (
        <div className="banner error">
          <span>{tunnel.error}</span>
        </div>
      ) : null}

      {running && tunnel?.url ? (
        <div className="tunnel-body">
          <CopyField label="Tunnel address" value={tunnel.url} />
          <CopyField
            label="RuName Auth Accepted URL"
            value={tunnel.callbackUrl ?? `${tunnel.url}/api/auth/callback`}
          />
          <ol className="tunnel-steps">
            <li>Open the eBay Developer Portal and edit your RuName.</li>
            <li>
              Set <strong>Auth Accepted URL</strong> to the callback URL above.
            </li>
            <li>
              Return here and click <strong>Connect account</strong>.
            </li>
            <li>Stop the tunnel when you have finished adding accounts.</li>
          </ol>
          <p className="muted small">
            This URL changes every time you start the tunnel. Only the eBay OAuth callback
            is reachable through it; the rest of the app stays on this computer.
          </p>
          {config?.ruName ? (
            <p className="muted small">
              RuName: <code>{config.ruName}</code>
            </p>
          ) : null}
        </div>
      ) : null}

      {tunnel && tunnel.log.length > 0 && !running ? (
        <details className="tunnel-log">
          <summary>Tunnel log</summary>
          <pre className="code">{tunnel.log.join("\n")}</pre>
        </details>
      ) : null}
    </section>
  );
}

function CopyField({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Older browsers: show the text so the user can copy it manually.
      window.prompt(`Copy ${label}`, value);
    }
  }

  return (
    <div className="copy-field">
      <span className="copy-label">{label}</span>
      <div className="copy-row">
        <code>{value}</code>
        <button type="button" className="btn ghost sm" onClick={() => void copy()}>
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
    </div>
  );
}

function DiagnosticsPanel({ autoOpen = false }: { autoOpen?: boolean }) {
  const [events, setEvents] = useState<AuthEvent[] | null>(null);
  const [loading, setLoading] = useState(false);
  const detailsRef = useRef<HTMLDetailsElement>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setEvents(await api.authEvents());
    } catch {
      setEvents([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (autoOpen && detailsRef.current && !detailsRef.current.open) {
      detailsRef.current.open = true;
      void load();
    }
  }, [autoOpen, load]);

  const latestError = events?.find((event) => event.kind === "error") ?? null;

  return (
    <details
      ref={detailsRef}
      className="panel diagnostics"
      onToggle={(event) => {
        if ((event.currentTarget as HTMLDetailsElement).open && events === null) {
          void load();
        }
      }}
    >
      <summary>
        Connection diagnostics
        {latestError ? <span className="diag-flag">last attempt failed</span> : null}
      </summary>

      <div className="diag-body">
        <p className="muted small">
          Every authorize/callback step is recorded here and in the server console. Clear
          it before retrying so the next attempt is easy to read.
        </p>
        <div className="actions">
          <button type="button" className="btn sm" onClick={() => void load()} disabled={loading}>
            {loading ? "Loading…" : "Refresh"}
          </button>
          <button
            type="button"
            className="btn ghost sm"
            onClick={async () => {
              await api.clearAuthEvents();
              await load();
            }}
          >
            Clear log
          </button>
        </div>

        {events === null ? (
          <p className="muted small">Open this panel to load events.</p>
        ) : events.length === 0 ? (
          <p className="muted small">No OAuth activity recorded yet.</p>
        ) : (
          <ul className="event-list">
            {events.slice(0, 20).map((event) => (
              <li key={event.id} className={`event ${event.kind}`}>
                <div className="event-head">
                  <Badge
                    tone={
                      event.kind === "error"
                        ? "bad"
                        : event.kind === "warn"
                          ? "warn"
                          : event.kind === "connected"
                            ? "good"
                            : "neutral"
                    }
                  >
                    {event.kind}
                  </Badge>
                  <span className="muted small">{formatDate(event.createdAt)}</span>
                </div>
                <div className="event-message">{event.message}</div>
                {event.detail ? (
                  <details className="event-detail">
                    <summary>detail</summary>
                    <pre className="code">{event.detail}</pre>
                  </details>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>
    </details>
  );
}

function AccountCard({
  account,
  onAccountsChanged,
  notify,
  busy,
  setBusy,
}: {
  account: Account;
  onAccountsChanged: () => Promise<Account[]>;
  notify: Props["notify"];
  busy: string | null;
  setBusy: (value: string | null) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [enabled, setEnabled] = useState(account.businessPoliciesEnabled);
  const [fulfillmentId, setFulfillmentId] = useState(
    account.policies?.defaults.fulfillmentPolicyId ??
      account.policies?.fulfillment[0]?.id ??
      "",
  );
  const [paymentId, setPaymentId] = useState(
    account.policies?.defaults.paymentPolicyId ?? account.policies?.payment[0]?.id ?? "",
  );
  const [returnId, setReturnId] = useState(
    account.policies?.defaults.returnPolicyId ?? account.policies?.return[0]?.id ?? "",
  );

  const syncing = busy === `sync:${account.id}`;
  const fetching = busy === `policies:${account.id}`;
  const saving = busy === `save:${account.id}`;

  async function sync() {
    setBusy(`sync:${account.id}`);
    try {
      const result = await api.syncAccount(account.id);
      notify({
        kind: result.failed.length ? "warn" : "success",
        text: `Synced ${result.stored}/${result.fetched} listings${
          result.failed.length ? ` · ${result.failed.length} failed` : ""
        }.`,
      });
      await onAccountsChanged();
    } catch (err) {
      notify({ kind: "error", text: (err as Error).message });
    } finally {
      setBusy(null);
    }
  }

  async function fetchPolicies() {
    setBusy(`policies:${account.id}`);
    try {
      const policies = await api.fetchPolicies(account.id);
      setFulfillmentId((value) => value || policies.fulfillment[0]?.id || "");
      setPaymentId((value) => value || policies.payment[0]?.id || "");
      setReturnId((value) => value || policies.return[0]?.id || "");
      notify({
        kind: "success",
        text: `Fetched ${policies.fulfillment.length} shipping, ${policies.payment.length} payment and ${policies.return.length} return policies.`,
      });
      await onAccountsChanged();
    } catch (err) {
      notify({ kind: "error", text: (err as Error).message });
    } finally {
      setBusy(null);
    }
  }

  async function save() {
    setBusy(`save:${account.id}`);
    try {
      await api.updateAccount(account.id, {
        businessPoliciesEnabled: enabled,
        defaults: {
          fulfillmentPolicyId: fulfillmentId || undefined,
          paymentPolicyId: paymentId || undefined,
          returnPolicyId: returnId || undefined,
        },
      });
      notify({ kind: "success", text: "Account settings saved." });
      await onAccountsChanged();
      setExpanded(false);
    } catch (err) {
      notify({ kind: "error", text: (err as Error).message });
    } finally {
      setBusy(null);
    }
  }

  async function remove() {
    if (!window.confirm(`Remove ${account.username ?? "this account"} and all of its local listings?`)) {
      return;
    }
    setBusy(`delete:${account.id}`);
    try {
      await api.deleteAccount(account.id);
      notify({ kind: "success", text: "Account removed." });
      await onAccountsChanged();
    } catch (err) {
      notify({ kind: "error", text: (err as Error).message });
    } finally {
      setBusy(null);
    }
  }

  return (
    <article className="card account-card">
      <div className="card-head">
        <div>
          <div className="card-title">{account.username ?? "Seller profile not read"}</div>
          <div className="muted small">
            {account.ebayUserId ?? "Authorized, but eBay did not return the seller profile"}
          </div>
        </div>
        <Badge tone={account.tokenValid ? "good" : "bad"}>
          {account.tokenValid ? "token ok" : "reconnect"}
        </Badge>
      </div>

      <dl className="meta-grid">
        <div>
          <dt>Environment</dt>
          <dd>{account.environment}</dd>
        </div>
        <div>
          <dt>Marketplace</dt>
          <dd>{account.marketplaceId}</dd>
        </div>
        <div>
          <dt>Access token</dt>
          <dd>{formatDate(account.accessTokenExpiresAt)}</dd>
        </div>
        <div>
          <dt>Business policies</dt>
          <dd>{account.businessPoliciesEnabled ? "enabled" : "off"}</dd>
        </div>
      </dl>

      <div className="actions">
        <button type="button" className="btn primary sm" onClick={sync} disabled={syncing}>
          {syncing ? "Syncing…" : "Sync listings"}
        </button>
        <button type="button" className="btn sm" onClick={fetchPolicies} disabled={fetching}>
          {fetching ? "Fetching…" : "Fetch policies"}
        </button>
        <button type="button" className="btn ghost sm" onClick={() => setExpanded((v) => !v)}>
          {expanded ? "Hide settings" : "Settings"}
        </button>
        <button type="button" className="btn danger sm" onClick={remove} disabled={busy === `delete:${account.id}`}>
          Remove
        </button>
      </div>

      {expanded ? (
        <div className="settings">
          <label className="check-row">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(event) => setEnabled(event.target.checked)}
            />
            This account uses eBay business policies
          </label>

          {enabled ? (
            <div className="policy-grid">
              <PolicySelect
                label="Shipping policy"
                value={fulfillmentId}
                onChange={setFulfillmentId}
                options={account.policies?.fulfillment ?? []}
              />
              <PolicySelect
                label="Payment policy"
                value={paymentId}
                onChange={setPaymentId}
                options={account.policies?.payment ?? []}
              />
              <PolicySelect
                label="Return policy"
                value={returnId}
                onChange={setReturnId}
                options={account.policies?.return ?? []}
              />
            </div>
          ) : (
            <p className="muted small">
              When disabled, transferred listings copy the source shipping and return
              details directly. Turn this on if the target account rejects those with a
              business-policy error.
            </p>
          )}

          <div className="actions">
            <button type="button" className="btn primary sm" onClick={save} disabled={saving}>
              {saving ? "Saving…" : "Save settings"}
            </button>
          </div>
        </div>
      ) : null}
    </article>
  );
}

function PolicySelect({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: PolicySummary[];
}) {
  return (
    <label className="field">
      <span>{label}</span>
      <select value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="">— none —</option>
        {options.map((option) => (
          <option key={option.id} value={option.id}>
            {option.name || option.id}
          </option>
        ))}
      </select>
    </label>
  );
}
