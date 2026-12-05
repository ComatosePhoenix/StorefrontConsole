import { useState } from "react";
import type { Account, ListingDetail } from "../../shared/types.ts";
import { api } from "../api.ts";
import { parsePicturesText, parseSpecificsText } from "../draft.ts";

interface Props {
  accounts: Account[];
  onClose: () => void;
  onCreated: (listing: ListingDetail) => void;
  notify: (banner: { kind: "info" | "success" | "error" | "warn"; text: string }) => void;
}

export default function DraftComposer({ accounts, onClose, onCreated, notify }: Props) {
  const [accountId, setAccountId] = useState(accounts[0]?.id ?? "");
  const [title, setTitle] = useState("");
  const [price, setPrice] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [categoryId, setCategoryId] = useState("");
  const [conditionId, setConditionId] = useState("");
  const [conditionDescription, setConditionDescription] = useState("");
  const [sku, setSku] = useState("");
  const [duration, setDuration] = useState("GTC");
  const [dispatch, setDispatch] = useState("3");
  const [country, setCountry] = useState("US");
  const [location, setLocation] = useState("");
  const [postalCode, setPostalCode] = useState("");
  const [shippingService, setShippingService] = useState("USPSPriority");
  const [shippingCost, setShippingCost] = useState("0.00");
  const [returnsAccepted, setReturnsAccepted] = useState(true);
  const [returnsWithin, setReturnsWithin] = useState("Days_30");
  const [returnPaidBy, setReturnPaidBy] = useState("Buyer");
  const [description, setDescription] = useState("");
  const [picturesText, setPicturesText] = useState("");
  const [specificsText, setSpecificsText] = useState("");
  const [busy, setBusy] = useState(false);

  async function save() {
    if (!accountId) {
      notify({ kind: "warn", text: "Choose the account this draft belongs to." });
      return;
    }

    const priceNumber = price.trim() ? Number(price) : null;
    const quantityNumber = quantity.trim() ? Number(quantity) : 1;
    const dispatchNumber = dispatch.trim() ? Number(dispatch) : null;
    const shippingCostNumber = Number(shippingCost);

    setBusy(true);
    try {
      const created = await api.createDraft({
        accountId,
        title: title.trim(),
        description,
        price:
          priceNumber !== null && Number.isFinite(priceNumber) && priceNumber > 0
            ? priceNumber
            : null,
        quantity:
          Number.isFinite(quantityNumber) && quantityNumber >= 1
            ? Math.trunc(quantityNumber)
            : 1,
        categoryId: categoryId.trim() || null,
        conditionId: conditionId.trim() || null,
        conditionDescription: conditionDescription.trim() || null,
        sku: sku.trim() || null,
        listingDuration: duration.trim() || null,
        dispatchTimeMax:
          dispatchNumber !== null && Number.isFinite(dispatchNumber)
            ? Math.trunc(dispatchNumber)
            : null,
        country: country.trim() || null,
        location: location.trim() || null,
        postalCode: postalCode.trim() || null,
        pictures: parsePicturesText(picturesText),
        itemSpecifics: parseSpecificsText(specificsText),
        shippingService: shippingService.trim() || null,
        shippingCost:
          Number.isFinite(shippingCostNumber) && shippingCostNumber >= 0
            ? shippingCostNumber
            : 0,
        returnsAccepted,
        returnsWithin: returnsAccepted ? returnsWithin : null,
        returnShippingPaidBy: returnsAccepted ? returnPaidBy : null,
      });
      notify({ kind: "success", text: "Draft created locally. Publish it when it is ready." });
      onCreated(created);
      onClose();
    } catch (err) {
      notify({ kind: "error", text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <aside className="drawer" onClick={(event) => event.stopPropagation()}>
        <header className="drawer-head">
          <div>
            <div className="muted small">Local draft</div>
            <h2>New draft listing</h2>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            ×
          </button>
        </header>

        <div className="drawer-body">
          <p className="muted small">
            A draft lives only in Storefront Console. Buyers cannot see it and nothing is sent
            to eBay until you publish it. To start from a complete listing, close this and use
            <strong> Duplicate as draft</strong> on an existing listing.
          </p>

          <section className="section">
            <h3>Draft details</h3>
            <div className="form-grid">
              <label className="field span-2">
                <span>Account</span>
                <select
                  value={accountId}
                  onChange={(event) => setAccountId(event.target.value)}
                >
                  {accounts.map((account) => (
                    <option key={account.id} value={account.id}>
                      {account.username ?? account.id.slice(0, 8)} ({account.environment})
                    </option>
                  ))}
                </select>
              </label>

              <label className="field span-2">
                <span>
                  Title <em>{title.length}/80</em>
                </span>
                <input
                  value={title}
                  maxLength={80}
                  placeholder="What are you selling?"
                  onChange={(event) => setTitle(event.target.value)}
                />
              </label>

              <label className="field">
                <span>Price</span>
                <input
                  inputMode="decimal"
                  value={price}
                  placeholder="0.00"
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
                  placeholder="e.g. 3323"
                  onChange={(event) => setCategoryId(event.target.value)}
                />
              </label>

              <label className="field">
                <span>Condition id</span>
                <input
                  value={conditionId}
                  placeholder="e.g. 1000"
                  onChange={(event) => setConditionId(event.target.value)}
                />
              </label>

              <label className="field">
                <span>SKU</span>
                <input value={sku} onChange={(event) => setSku(event.target.value)} />
              </label>

              <label className="field">
                <span>Listing duration</span>
                <input
                  value={duration}
                  placeholder="GTC"
                  onChange={(event) => setDuration(event.target.value)}
                />
              </label>

              <label className="field">
                <span>Dispatch time (days)</span>
                <input
                  inputMode="numeric"
                  value={dispatch}
                  onChange={(event) => setDispatch(event.target.value)}
                />
              </label>

              <label className="field">
                <span>Country</span>
                <input
                  value={country}
                  maxLength={10}
                  onChange={(event) => setCountry(event.target.value)}
                />
              </label>

              <label className="field">
                <span>Location</span>
                <input
                  value={location}
                  placeholder="City, State"
                  onChange={(event) => setLocation(event.target.value)}
                />
              </label>

              <label className="field">
                <span>Postal code</span>
                <input
                  value={postalCode}
                  onChange={(event) => setPostalCode(event.target.value)}
                />
              </label>

              <label className="field span-2">
                <span>Condition description</span>
                <input
                  value={conditionDescription}
                  onChange={(event) => setConditionDescription(event.target.value)}
                />
              </label>

              <label className="field span-2">
                <span>Description (HTML allowed)</span>
                <textarea
                  rows={7}
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                />
              </label>
            </div>
          </section>

          <section className="section">
            <h3>Shipping and returns</h3>
            <p className="muted small">
              Used when the account does not use eBay business policies. Listings duplicated
              from an existing item keep their original shipping and return settings.
            </p>
            <div className="form-grid">
              <label className="field">
                <span>Shipping service</span>
                <input
                  value={shippingService}
                  placeholder="USPSPriority"
                  onChange={(event) => setShippingService(event.target.value)}
                />
              </label>

              <label className="field">
                <span>Shipping cost</span>
                <input
                  inputMode="decimal"
                  value={shippingCost}
                  placeholder="0.00"
                  onChange={(event) => setShippingCost(event.target.value)}
                />
              </label>

              <label className="field check-row span-2">
                <input
                  type="checkbox"
                  checked={returnsAccepted}
                  onChange={(event) => setReturnsAccepted(event.target.checked)}
                />
                Returns accepted
              </label>

              {returnsAccepted ? (
                <>
                  <label className="field">
                    <span>Returns within</span>
                    <select
                      value={returnsWithin}
                      onChange={(event) => setReturnsWithin(event.target.value)}
                    >
                      <option value="Days_14">14 days</option>
                      <option value="Days_30">30 days</option>
                      <option value="Days_60">60 days</option>
                      <option value="Days_90">90 days</option>
                    </select>
                  </label>

                  <label className="field">
                    <span>Return shipping paid by</span>
                    <select
                      value={returnPaidBy}
                      onChange={(event) => setReturnPaidBy(event.target.value)}
                    >
                      <option value="Buyer">Buyer</option>
                      <option value="Seller">Seller</option>
                    </select>
                  </label>
                </>
              ) : null}
            </div>
          </section>

          <section className="section">
            <h3>Pictures and item specifics</h3>
            <div className="form-grid">
              <label className="field span-2">
                <span>Picture URLs (one per line)</span>
                <textarea
                  rows={4}
                  value={picturesText}
                  placeholder="https://…"
                  onChange={(event) => setPicturesText(event.target.value)}
                />
              </label>

              <label className="field span-2">
                <span>Item specifics (Name: Value; Value)</span>
                <textarea
                  rows={4}
                  value={specificsText}
                  placeholder={"Brand: Canon\nFocal Length: 50mm"}
                  onChange={(event) => setSpecificsText(event.target.value)}
                />
              </label>
            </div>
          </section>

          <div className="actions">
            <button type="button" className="btn primary" onClick={() => void save()} disabled={busy || !accountId}>
              {busy ? "Creating…" : "Create draft"}
            </button>
            <button type="button" className="btn ghost" onClick={onClose} disabled={busy}>
              Cancel
            </button>
          </div>
        </div>
      </aside>
    </div>
  );
}
