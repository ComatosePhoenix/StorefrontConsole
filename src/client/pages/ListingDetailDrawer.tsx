import { useMemo, useState } from "react";
import type {
  Account,
  ImageMode,
  ListingActionResult,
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
  const [endSource, setEndSource] = useState(true);
  const [busy, setBusy] = useState<"verify" | "create" | "revise" | null>(null);
  const [lifecycleBusy, setLifecycleBusy] = useState<
    "activate" | "deactivate" | "delete" | null
  >(null);
  const [result, setResult] = useState<TransferResult | null>(null);
  const [reviseResult, setReviseResult] = useState<ReviseResult | null>(null);
  const [listingResult, setListingResult] = useState<ListingActionResult | null>(null);
  // Tracks the listing after end/relist/delete, since the parent's selected copy
  // is not updated by those actions.
  const [current, setCurrent] = useState<ListingDetail>(detail);

  const target = accounts.find((account) => account.id === targetId);
  const working = busy !== null || lifecycleBusy !== null;

  function body(): TransferRequest {
    const priceNumber = Number(price);
    const quantityNumber = Number(quantity);
    const dispatchNumber = dispatch.trim() ? Number(dispatch) : undefined;

    return {
      sourceListingId: current.id,
      targetAccountId: targetId,
      imageMode,
      endSource,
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
        `Push these edits to eBay on ${label}? This changes the live listing (item ${current.ebayItemId ?? "?"}).`,
      )
    ) {
      return;
    }

    setBusy("revise");
    setReviseResult(null);
    try {
      const response = await api.reviseListing(current.id, body().overrides ?? {});
      setReviseResult(response);

      if (response.success) {
        setCurrent(response.listing);
        notify({
          kind: "success",
          text: `eBay applied the changes to item ${response.listing.ebayItemId ?? "?"}.`,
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
        const endWarning = response.warnings.find((warning) =>
          warning.includes("source listing was not ended"),
        );
        const targetName = target?.username ?? "target";
        const summary =
          mode === "verify"
            ? "eBay accepted the listing (not created yet)."
            : endSource && !endWarning
              ? `Moved to ${targetName} as item ${response.transfer.newItemId ?? "?"}.`
              : endSource
                ? `Created on ${targetName} as item ${response.transfer.newItemId ?? "?"}.`
                : `Copied to ${targetName} as item ${response.transfer.newItemId ?? "?"}.`;
        notify({
          kind: endWarning ? "warn" : "success",
          text: summary + (endWarning ? ` ${endWarning}` : ""),
        });
        if (mode === "create") {
          await onChanged();
          try {
            setCurrent(await api.listing(current.id));
          } catch {
            // The source record stays as-is if it cannot be refreshed.
          }
        }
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

  async function deactivate() {
    const label = sourceAccount?.username ?? "this account";
    if (
      !window.confirm(
        `End item ${current.ebayItemId ?? "?"} on ${label}? Buyers will no longer see it, but the record stays here as ended.`,
      )
    ) {
      return;
    }

    setLifecycleBusy("deactivate");
    setListingResult(null);
    try {
      const response = await api.deactivateListing(current.id);
      setListingResult(response);
      setCurrent(response.listing);

      if (response.success) {
        notify({
          kind: "success",
          text: `Ended item ${response.listing.ebayItemId ?? "?"} on eBay.`,
        });
        await onChanged();
      } else {
        notify({
          kind: "error",
          text: response.errors[0]?.message ?? "eBay rejected the request.",
        });
      }
    } catch (err) {
      notify({ kind: "error", text: (err as Error).message });
    } finally {
      setLifecycleBusy(null);
    }
  }

  async function activate() {
    const label = sourceAccount?.username ?? "this account";
    if (
      !window.confirm(
        `Relist item ${current.ebayItemId ?? "?"} on ${label}? eBay creates a new item id and the old entry is marked ended here.`,
      )
    ) {
      return;
    }

    setLifecycleBusy("activate");
    setListingResult(null);
    try {
      const response = await api.activateListing(current.id);
      setListingResult(response);
      setCurrent(response.listing);

      if (response.success) {
        notify({
          kind: "success",
          text: `Relisted as item ${response.listing.ebayItemId ?? "?"}.`,
        });
        await onChanged();
      } else {
        notify({
          kind: "error",
          text: response.errors[0]?.message ?? "eBay rejected the relist.",
        });
      }
    } catch (err) {
      notify({ kind: "error", text: (err as Error).message });
    } finally {
      setLifecycleBusy(null);
    }
  }

  async function remove() {
    const isActive = current.status === "active";
    const prompt = isActive
      ? `End item ${current.ebayItemId ?? "?"} on eBay and remove it from Storefront Console? eBay keeps its own ended-listing history.`
      : "Remove this ended listing from Storefront Console? This does not change anything on eBay.";
    if (!window.confirm(prompt)) return;

    setLifecycleBusy("delete");
    try {
      await api.deleteListing(current.id, isActive);
      notify({
        kind: "success",
        text: isActive
          ? "Listing ended on eBay and removed from Storefront Console."
          : "Listing removed from Storefront Console.",
      });
      await onChanged();
      onClose();
    } catch (err) {
      notify({ kind: "error", text: (err as Error).message });
    } finally {
      setLifecycleBusy(null);
    }
  }

  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <aside className="drawer" onClick={(event) => event.stopPropagation()}>
        <header className="drawer-head">
          <div>
            <div className="muted small">
              {sourceAccount?.username ?? current.accountId} · {current.ebayItemId ?? "local"}
            </div>
            <h2>{current.title || "(untitled listing)"}</h2>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            ×
          </button>
        </header>

        <div className="drawer-body">
          <div className="chips">
            <Badge tone={current.status === "active" ? "good" : "neutral"}>{current.status}</Badge>
            <Badge tone="info">{formatMoney(current.price, current.currency)}</Badge>
            <Badge tone="neutral">qty {current.quantity}</Badge>
            <Badge tone="neutral">sold {current.quantitySold}</Badge>
            {current.conditionId ? <Badge tone="neutral">cond {current.conditionId}</Badge> : null}
            <Badge tone="neutral">synced {formatDate(current.lastSyncedAt)}</Badge>
          </div>

          {current.pictures.length > 0 ? (
            <div className="picture-strip">
              {current.pictures.slice(0, 8).map((url) => (
                <a key={url} href={url} target="_blank" rel="noreferrer">
                  <img src={url} alt="" loading="lazy" />
                </a>
              ))}
            </div>
          ) : null}

          <section className="section">
            <h3>Listing controls</h3>
            <p className="muted small">
              Deactivate ends the live listing on eBay but keeps the record here as ended.
              Activate relists it and gives it a new eBay item id. Delete removes it from
              Storefront Console, ending it on eBay first when it is still live.
            </p>
            <div className="actions">
              {current.status === "active" ? (
                <button
                  type="button"
                  className="btn"
                  onClick={() => void deactivate()}
                  disabled={working}
                >
                  {lifecycleBusy === "deactivate" ? "Ending…" : "Deactivate on eBay"}
                </button>
              ) : current.status === "ended" ? (
                <button
                  type="button"
                  className="btn"
                  onClick={() => void activate()}
                  disabled={working}
                >
                  {lifecycleBusy === "activate" ? "Relisting…" : "Activate (relist)"}
                </button>
              ) : (
                <span className="muted small">Draft listings are not live on eBay yet.</span>
              )}
              <button
                type="button"
                className="btn danger"
                onClick={() => void remove()}
                disabled={working}
              >
                {lifecycleBusy === "delete"
                  ? "Deleting…"
                  : current.status === "active"
                    ? "End & delete…"
                    : "Delete…"}
              </button>
            </div>
          </section>

          {listingResult ? <ListingActionResultView result={listingResult} /> : null}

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
                disabled={working}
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

                <label className="check-row">
                  <input
                    type="checkbox"
                    checked={endSource}
                    onChange={(event) => setEndSource(event.target.checked)}
                    disabled={working}
                  />
                  End the original listing on eBay after the copy is created
                </label>

                <div className="actions">
                  <button
                    type="button"
                    className="btn"
                    onClick={() => void run("verify")}
                    disabled={working}
                  >
                    {busy === "verify" ? "Verifying…" : "Verify with eBay"}
                  </button>
                  <button
                    type="button"
                    className="btn primary"
                    onClick={() => void run("create")}
                    disabled={working}
                  >
                    {busy === "create"
                      ? endSource
                        ? "Moving…"
                        : "Creating…"
                      : endSource
                        ? "Move to target"
                        : "Create copy on target"}
                  </button>
                </div>
                <p className="muted small">
                  Verify calls <code>VerifyAddFixedPriceItem</code> and creates nothing.
                  Create calls <code>AddFixedPriceItem</code> on the selected account
                  {endSource
                    ? ` and then ends item ${current.ebayItemId ?? "?"} on ${sourceAccount?.username ?? "the source account"}.`
                    : ", leaving the original listing live."}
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

function ListingActionResultView({ result }: { result: ListingActionResult }) {
  return (
    <ResultBody
      ack={result.ack}
      success={result.success}
      statusLabel={result.success ? `listing is ${result.listing.status}` : "failed"}
      newItemId={result.listing.ebayItemId}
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
