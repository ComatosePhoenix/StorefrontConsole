import { useMemo, useState } from "react";
import type {
  Account,
  ImageMode,
  ListingDetail,
  ReviseResult,
  TransferRequest,
  TransferResult,
} from "../../shared/types.ts";
import { api } from "../api.ts";
import { Badge, formatDate, formatMoney } from "../components/ui.tsx";

interface Props {
  detail: ListingDetail;
  accounts: Account[];
  onClose: () => void;
  onChanged: () => Promise<void>;
  notify: (banner: { kind: "info" | "success" | "error" | "warn"; text: string }) => void;
}

export default function ListingDetailDrawer({
  detail,
  accounts,
  onClose,
  onChanged,
  notify,
}: Props) {
  const sourceAccount = accounts.find((account) => account.id === detail.accountId);
  const targets = useMemo(
    () =>
      accounts.filter(
        (account) =>
          account.id !== detail.accountId &&
          (!sourceAccount || account.environment === sourceAccount.environment),
      ),
    [accounts, detail.accountId, sourceAccount],
  );

  const [title, setTitle] = useState(detail.title);
  const [description, setDescription] = useState(detail.description);
  const [price, setPrice] = useState(detail.price !== null ? String(detail.price) : "");
  const [quantity, setQuantity] = useState(String(detail.quantity));
  const [categoryId, setCategoryId] = useState(detail.categoryId ?? "");
  const [sku, setSku] = useState(detail.sku ?? "");
  const [dispatch, setDispatch] = useState(
    detail.dispatchTimeMax !== null ? String(detail.dispatchTimeMax) : "",
  );
  const [targetId, setTargetId] = useState(targets[0]?.id ?? "");
  const [imageMode, setImageMode] = useState<ImageMode>("reuse");
  const [busy, setBusy] = useState<"verify" | "create" | "revise" | null>(null);
  const [result, setResult] = useState<TransferResult | null>(null);
  const [reviseResult, setReviseResult] = useState<ReviseResult | null>(null);

  const target = accounts.find((account) => account.id === targetId);

  function body(): TransferRequest {
    const priceNumber = Number(price);
    const quantityNumber = Number(quantity);
    const dispatchNumber = dispatch.trim() ? Number(dispatch) : undefined;

    return {
      sourceListingId: detail.id,
      targetAccountId: targetId,
      imageMode,
      overrides: {
        title: title.trim() || undefined,
        description,
        price:
          Number.isFinite(priceNumber) && priceNumber > 0 ? priceNumber : undefined,
        quantity:
          Number.isFinite(quantityNumber) && quantityNumber >= 1
            ? Math.trunc(quantityNumber)
            : undefined,
        categoryId: categoryId.trim() || undefined,
        sku: sku.trim() || undefined,
        dispatchTimeMax:
          dispatchNumber !== undefined && Number.isFinite(dispatchNumber)
            ? Math.trunc(dispatchNumber)
            : undefined,
      },
    };
  }

  async function saveToEbay() {
    const label = sourceAccount?.username ?? "this account";
    if (
      !window.confirm(
        `Push these edits to eBay on ${label}? This changes the live listing (item ${detail.ebayItemId ?? "?"}).`,
      )
    ) {
      return;
    }

    setBusy("revise");
    setReviseResult(null);
    try {
      const response = await api.reviseListing(detail.id, body().overrides ?? {});
      setReviseResult(response);

      if (response.success) {
        notify({
          kind: "success",
          text: `eBay applied the changes to item ${detail.ebayItemId ?? "?"}.`,
        });
        await onChanged();
      } else {
        notify({
          kind: "error",
          text: response.errors[0]?.message ?? "eBay rejected the revision.",
        });
      }
    } catch (err) {
      notify({ kind: "error", text: (err as Error).message });
    } finally {
      setBusy(null);
    }
  }

  async function run(mode: "verify" | "create") {
    if (!targetId) {
      notify({ kind: "warn", text: "Choose a target account first." });
      return;
    }
    setBusy(mode);
    setResult(null);
    try {
      const response =
        mode === "verify"
          ? await api.verify(body())
          : await api.createTransfer(body());

      setResult(response);

      if (response.success) {
        notify({
          kind: "success",
          text:
            mode === "verify"
              ? "eBay accepted the listing (not created yet)."
              : `Created on ${target?.username ?? "target"} as item ${response.transfer.newItemId ?? "?"}.`,
        });
        if (mode === "create") await onChanged();
      } else {
        notify({
          kind: "error",
          text: response.errors[0]?.message ?? "eBay rejected the listing.",
        });
      }
    } catch (err) {
      notify({ kind: "error", text: (err as Error).message });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <aside className="drawer" onClick={(event) => event.stopPropagation()}>
        <header className="drawer-head">
          <div>
            <div className="muted small">
              {sourceAccount?.username ?? detail.accountId} · {detail.ebayItemId ?? "local"}
            </div>
            <h2>{detail.title || "(untitled listing)"}</h2>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            ×
          </button>
        </header>

        <div className="drawer-body">
          <div className="chips">
            <Badge tone={detail.status === "active" ? "good" : "neutral"}>{detail.status}</Badge>
            <Badge tone="info">{formatMoney(detail.price, detail.currency)}</Badge>
            <Badge tone="neutral">qty {detail.quantity}</Badge>
            <Badge tone="neutral">sold {detail.quantitySold}</Badge>
            {detail.conditionId ? <Badge tone="neutral">cond {detail.conditionId}</Badge> : null}
            <Badge tone="neutral">synced {formatDate(detail.lastSyncedAt)}</Badge>
          </div>

          {detail.pictures.length > 0 ? (
            <div className="picture-strip">
              {detail.pictures.slice(0, 8).map((url) => (
                <a key={url} href={url} target="_blank" rel="noreferrer">
                  <img src={url} alt="" loading="lazy" />
                </a>
              ))}
            </div>
          ) : null}

          <section className="section">
            <h3>Edit before transfer</h3>
            <div className="form-grid">
              <label className="field span-2">
                <span>Title <em>{title.length}/80</em></span>
                <input
                  value={title}
                  maxLength={100}
                  onChange={(event) => setTitle(event.target.value)}
                />
              </label>

              <label className="field">
                <span>Price</span>
                <input
                  inputMode="decimal"
                  value={price}
                  onChange={(event) => setPrice(event.target.value)}
                />
              </label>

              <label className="field">
                <span>Quantity</span>
                <input
                  inputMode="numeric"
                  value={quantity}
                  onChange={(event) => setQuantity(event.target.value)}
                />
              </label>

              <label className="field">
                <span>Category id</span>
                <input
                  value={categoryId}
                  onChange={(event) => setCategoryId(event.target.value)}
                />
              </label>

              <label className="field">
                <span>SKU</span>
                <input value={sku} onChange={(event) => setSku(event.target.value)} />
              </label>

              <label className="field">
                <span>Dispatch time (days)</span>
                <input
                  inputMode="numeric"
                  value={dispatch}
                  onChange={(event) => setDispatch(event.target.value)}
                />
              </label>

              <label className="field span-2">
                <span>Description (HTML allowed)</span>
                <textarea
                  rows={8}
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                />
              </label>
            </div>
          </section>

          <section className="section">
            <h3>Save to this account</h3>
            <p className="muted small">
              Sends the edits above with <code>ReviseFixedPriceItem</code>, changing the live
              listing on {sourceAccount?.username ?? "this account"}. Nothing else is
              created.
            </p>
            <div className="actions">
              <button
                type="button"
                className="btn"
                onClick={() => void saveToEbay()}
                disabled={busy !== null}
              >
                {busy === "revise" ? "Saving…" : "Push edits to eBay"}
              </button>
            </div>
          </section>

          {reviseResult ? <ReviseResultView result={reviseResult} /> : null}

          <section className="section">
            <h3>Transfer to another storefront</h3>

            {targets.length === 0 ? (
              <p className="muted">
                Connect a second account in the same eBay environment to enable transfers.
              </p>
            ) : (
              <>
                <div className="form-grid">
                  <label className="field">
                    <span>Target account</span>
                    <select value={targetId} onChange={(event) => setTargetId(event.target.value)}>
                      {targets.map((account) => (
                        <option key={account.id} value={account.id}>
                          {account.username ?? account.id.slice(0, 8)} ({account.environment})
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="field">
                    <span>Images</span>
                    <select
                      value={imageMode}
                      onChange={(event) => setImageMode(event.target.value as ImageMode)}
                    >
                      <option value="reuse">Reuse eBay-hosted URLs (fast)</option>
                      <option value="rehost">Re-upload to target via Media API</option>
                    </select>
                  </label>
                </div>

                {target?.businessPoliciesEnabled ? (
                  <p className="muted small">
                    Target uses business policies. Make sure defaults are set on the Accounts
                    page, otherwise eBay will reject the listing.
                  </p>
                ) : null}

                <div className="actions">
                  <button
                    type="button"
                    className="btn"
                    onClick={() => void run("verify")}
                    disabled={busy !== null}
                  >
                    {busy === "verify" ? "Verifying…" : "Verify with eBay"}
                  </button>
                  <button
                    type="button"
                    className="btn primary"
                    onClick={() => void run("create")}
                    disabled={busy !== null}
                  >
                    {busy === "create" ? "Creating…" : "Create on target"}
                  </button>
                </div>
                <p className="muted small">
                  Verify calls <code>VerifyAddFixedPriceItem</code> and creates nothing.
                  Create calls <code>AddFixedPriceItem</code> on the selected account.
                </p>
              </>
            )}
          </section>

          {result ? <TransferResultView result={result} /> : null}
        </div>
      </aside>
    </div>
  );
}

function TransferResultView({ result }: { result: TransferResult }) {
  return (
    <ResultBody
      ack={result.ack}
      success={result.success}
      statusLabel={result.transfer.status}
      newItemId={result.transfer.newItemId}
      errors={result.errors}
      warnings={result.warnings}
      requestXml={result.requestXml}
      responseXml={result.responseXml}
    />
  );
}

function ReviseResultView({ result }: { result: ReviseResult }) {
  return (
    <ResultBody
      ack={result.ack}
      success={result.success}
      statusLabel={result.success ? "revised" : "failed"}
      errors={result.errors}
      warnings={result.warnings}
      requestXml={result.requestXml}
      responseXml={result.responseXml}
    />
  );
}

function ResultBody({
  ack,
  success,
  statusLabel,
  newItemId,
  errors,
  warnings,
  requestXml,
  responseXml,
}: {
  ack: string;
  success: boolean;
  statusLabel: string;
  newItemId?: string | null;
  errors: { code: string; message: string; severity: string }[];
  warnings: string[];
  requestXml: string;
  responseXml: string;
}) {
  return (
    <section className={`section result ${success ? "ok" : "bad"}`}>
      <div className="result-head">
        <Badge tone={success ? "good" : "bad"}>{ack}</Badge>
        <strong>{statusLabel}</strong>
        {newItemId ? <span className="muted">item {newItemId}</span> : null}
      </div>

      {errors.length > 0 ? (
        <ul className="error-list">
          {errors.map((error, index) => (
            <li key={`${error.code}-${index}`}>
              {error.code ? <code>{error.code}</code> : null} {error.message}
            </li>
          ))}
        </ul>
      ) : null}

      {warnings.length > 0 ? (
        <ul className="warn-list">
          {warnings.map((warning, index) => (
            <li key={index}>{warning}</li>
          ))}
        </ul>
      ) : null}

      <details>
        <summary>Request XML</summary>
        <pre className="code">{requestXml}</pre>
      </details>
      <details>
        <summary>Response XML</summary>
        <pre className="code">{responseXml}</pre>
      </details>
    </section>
  );
}
