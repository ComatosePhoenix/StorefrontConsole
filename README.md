# Storefront Console

A local-first eBay listing manager for one person running multiple seller accounts.
It downloads active listings into a local SQLite database, lets you edit them, and
creates copies on a **different** account — which is the only way eBay supports moving
a listing between storefronts.

> **Status: v0.5 — moves, bulk moves, lifecycle, in-place editing, local drafts.**
> Working: OAuth, full listing download, local edit, push edits back to the same account
> (`ReviseFixedPriceItem`), verify, create-on-target, automatic source end on transfer,
> bulk moves, activate/deactivate/delete, local draft listings, draft publishing,
> transfer history, paged and sortable listing/transfer tables.
> Not built yet: scheduled sync, orders, and a category picker.

---

## What it does

| Capability | How |
| --- | --- |
| Connect multiple eBay sellers | OAuth 2.0 authorization-code flow, one token set per account |
| Keep tokens alive | Refresh tokens stored encrypted, access tokens refreshed automatically |
| Download listings | `GetMyeBaySelling` (all active-list pages, up to eBay's 25,000-item cap) + `GetItem` per listing |
| Store everything locally | SQLite (`data/app.db`), including shipping, returns and item specifics |
| Browse large inventories | Server-side paging (25/50/100/200 rows) and sorting by price, title, SKU, quantity, status or account |
| Edit before copying | Title, description, price, quantity, category, SKU, dispatch time |
| Draft listings | Create locally, edit, and duplicate before publishing |
| Publish a draft | `AddFixedPriceItem` on the draft's own account, then store the new item id |
| Push edits to the same account | `ReviseFixedPriceItem` (fixed-price listings) |
| Validate before creating | `VerifyAddFixedPriceItem` (creates nothing) |
| Move A → B | `AddFixedPriceItem` on the target, then `EndFixedPriceItem` on the source |
| Bulk move | Select many listings, choose one target, and run the same create-then-end path per item |
| Activate / deactivate | `RelistFixedPriceItem` / `EndFixedPriceItem` from the listing drawer |
| Delete a listing | Ends it on eBay first when it is still live, then removes the local row |
| Handle business policies | Fetches policies from the Account API, applies `SellerProfiles` |
| Handle images | Reuse eBay-hosted URLs, or re-upload via the Commerce Media API |
| Audit transfers and revisions | Request/response XML saved in `transfers` and `revisions` |
| Run as one executable | `npm run build:standalone` embeds the server and UI in `StorefrontConsole.exe` |

---

## Requirements

To **build or develop**:

- Node.js **22.6+** (this project was scaffolded and tested on Node 26).
  Node's built-in TypeScript stripping runs the server with no build step.

To **run the packaged executable**: no Node.js, npm, or separate web server.
Give the user the `release` folder and a filled-in `.env`.

Either way you need:

- An eBay developer keyset (sandbox is fine to start).
- A **sandbox test seller** to authorize against.

---

## Quick start

```powershell
npm install
Copy-Item .env.example .env
# edit .env with your eBay keyset
npm run dev
```

Open <http://localhost:5173>.

Other commands:

```powershell
npm run typecheck     # server + client TypeScript
npm run selftest      # offline XML parse/build tests
npm run build         # production client bundle into dist/
npm start             # serve API + built client from one process
npm run db:reset      # delete the local database
```

---

## Standalone executable (Windows)

Build a single file that runs the API **and** serves the UI with no Node.js
installation on the target machine:

```powershell
npm install
npm run build:standalone
```

Output:

```
release/
  StorefrontConsole.exe   server + embedded UI + SQLite + tunnel (~151 MB)
  .env.example            copy to .env and fill in eBay keys
  README.txt              plain-language instructions for the end user
```

The script bundles the server, embeds the Vite build as executable assets, copies
the current Node runtime into the executable, and applies the app icon/version
metadata. Run it on the oldest Windows version you need to support, since the
executable includes that Node build.

The executable, browser tab and in-app brand all use `assets/icon-source.png`.
After changing the artwork run `npm run icons` to regenerate the favicons and
`assets/StorefrontConsole.ico` (the generated files are checked in, so the normal
build does not need the image tooling).

### What the user does

1. Put the `release` folder somewhere writable (Desktop or Documents; avoid
   `C:\Program Files` unless they can write there).
2. Copy `.env.example` to `.env` and fill in the eBay keys. The packaged app
   reads `.env` from the **same folder as the executable**, not the current
   working directory.
3. Double-click `StorefrontConsole.exe`. The console window stays open and
   prints the UI URL; the default browser opens automatically.

Closing the console window stops the local server. A second launch while the
first is running detects the busy port, opens the existing app, and says so in
the console.

If startup fails, the console window **stays open** with the error, and the
details are appended to `storefront-console.log` next to the executable. A port
held by another program (for example a running `npm run dev`) is reported with
the port number and the `.env` setting to change.

The browser always opens the local server address (`http://127.0.0.1:<PORT>`).
`APP_URL` is ignored by packaged builds, so a leftover Vite URL such as
`http://localhost:5173` cannot send the browser to a dead page.

### Data location

`data\app.db` and `data\.secret` are created **next to the executable**. Back up
the whole `data` folder; copy `.secret` with the database or stored OAuth tokens
cannot be decrypted. Set `DATA_DIR` in `.env` to move the database elsewhere
(relative paths resolve against the executable folder). Startup errors are
written to `storefront-console.log` in the same folder.

### Packaged-build notes

- OAuth still needs an HTTPS callback. A local executable cannot receive eBay's
  redirect directly. Open **Accounts → Sign-in tunnel → Start tunnel**: the app
  launches an embedded Cloudflare Quick Tunnel and shows the exact
  `/api/auth/callback` URL to paste into the RuName. Stop the tunnel once the
  accounts are connected. `PUBLIC_BASE_URL` is only needed when you use a
  permanent custom domain instead of the built-in tunnel. `APP_URL` defaults to
  the local server in a packaged build, so the callback returns to the UI.
- Windows SmartScreen will warn because the executable is not code-signed.
  Choose **More info → Run anyway**, or sign the executable for distribution.
- Set `OPEN_BROWSER=0` in `.env` to stop the automatic browser launch.
- `npm run build:standalone` currently packages the runtime it is run on. The
  script handles Windows, macOS (`NODE_SEA` segment) and Linux, but the release
  folder layout and README text are Windows-oriented.

---

## eBay setup

### 1. Create a keyset

1. Sign in at <https://developer.ebay.com>.
2. Open **My Account → Application Keys**.
3. Copy the sandbox **Client ID (App ID)** and **Client Secret (Cert ID)**.

Put them in `.env`:

```ini
EBAY_ENVIRONMENT=sandbox
EBAY_CLIENT_ID=Your-App-ID
EBAY_CLIENT_SECRET=Your-Cert-ID
```

### 2. Register a redirect URL (RuName)

In **User Tokens → Get a Token from eBay via Your Application**, add an eBay redirect URL:

- **Auth Accepted URL**: must be **HTTPS**. eBay does not accept `http://localhost`.
- Point it at: `https://<your-public-host>/api/auth/callback`
- The portal generates an **RuName** — that string (not the URL) is the OAuth
  `redirect_uri`. Put it in `.env`:

```ini
EBAY_RUNAME=Your-RuName
```

The easiest way to get the HTTPS host is the **Sign-in tunnel** on the Accounts
page. Start it, copy the **RuName Auth Accepted URL** it shows, paste that into
the portal, then connect the account. The tunnel address changes every time it
starts, so update the portal whenever you restart it. Stop the tunnel once your
accounts are connected.

These values must describe the same host:

| Where | Value |
| --- | --- |
| RuName **Auth Accepted URL** | the tunnel's `/api/auth/callback` URL shown in the app |
| Built-in tunnel | forwards to `http://127.0.0.1:<PORT>` |
| `.env` `PUBLIC_BASE_URL` | only for a permanent custom domain; otherwise leave as local |

A mismatch sends eBay to a URL this app never sees, which looks like
"sign-in worked but no account appeared".

#### Using the built-in tunnel

The Accounts page has a **Sign-in tunnel** panel:

1. Click **Start tunnel**. The app unpacks its embedded `cloudflared` helper and
   starts a Cloudflare Quick Tunnel.
2. Copy **RuName Auth Accepted URL** into the RuName in the developer portal.
3. Click **Connect account** and finish signing in.
4. Click **Stop tunnel** when you are done adding accounts.

While the tunnel is running, it only serves the eBay OAuth callback; the UI and
API remain reachable only from this computer.

For development, run `npm run tunnel:setup` once to download the helper into
`vendor/`. `npm run build:standalone` embeds it automatically.

#### Manual alternatives

- **Cloudflare Tunnel** from a terminal:
  ```powershell
  cloudflared tunnel --url http://localhost:5174
  ```
  Copy the `https://….trycloudflare.com` URL, then set:
  ```ini
  PUBLIC_BASE_URL=https://your-tunnel.trycloudflare.com
  ```
  and register `https://your-tunnel.trycloudflare.com/api/auth/callback` in the portal.
- **ngrok**: `ngrok http 5174`
- **Your own domain** with a reverse proxy to `localhost:5174`.

The tunnel only needs to be up while you authorize and refresh tokens; afterwards the
app refreshes tokens in the background.

### 3. Scopes

Defaults:

```
https://api.ebay.com/oauth/api_scope
https://api.ebay.com/oauth/api_scope/sell.inventory
https://api.ebay.com/oauth/api_scope/sell.account
```

New sandbox keysets normally grant these. If authorization fails with `invalid_scope`,
trim `EBAY_SCOPES` to only what your keyset has enabled (the base scope is enough for
reading and creating listings; `sell.account` is only needed to fetch business policies).

### 4. Create a sandbox seller

1. Go to <https://developer.ebay.com/sandbox/register>.
2. Create a test user with a password.
3. In the app, **Connect account** and sign in as that sandbox user.

**Connect account** opens eBay in a new tab; the Accounts page keeps polling and updates
as soon as the account is stored. If the tab closes or the connection fails, expand
**Connection diagnostics** on the Accounts page to see the exact step and eBay error.

Repeat for a second sandbox seller to test cross-account transfer.

> Set `EBAY_ENVIRONMENT=production` and swap in production keys to go live. Never mix
> sandbox and production accounts: the app blocks transfers across environments.

---

## How the transfer works

```
Account A (source)                              Account B (target)
───────────────────                             ───────────────────
GetMyeBaySelling ─┐
                  ├─ GetItem ──► local SQLite ──► edit ──► VerifyAddFixedPriceItem
GetItem ──────────┘                                  │          │
                                                     │          ▼
                                                     │   AddFixedPriceItem
                                                     │          │
                                                     │ store new ItemID + XML audit
                                                     ▼
                                          ReviseFixedPriceItem (same account)
```

1. **Sync** pulls active listings for one or all accounts.
2. Open a listing and edit the fields you want to change.
3. **Push edits to eBay** sends `ReviseFixedPriceItem` for the listing's own account.
   The local copy is updated only when eBay accepts the change. Every attempt is
   written to the `revisions` table with its request/response XML.
4. **Verify** calls eBay's validation endpoint. Nothing is created; errors and warnings
   are shown with the raw XML.
5. **Create on target** repeats the request as a real `AddFixedPriceItem`.
6. Once the target item id is returned, the app ends the source listing with
   `EndFixedPriceItem` so a move does not leave the item live in both stores. Uncheck
   **End the original listing on eBay after the copy is created** to copy without ending.
7. The new item id is stored and mirrored into the target account's local listing table.
   If ending the source fails, the transfer still succeeds and the warning is shown and
   stored with the transfer.
8. From then on, a normal sync of the target account will keep it up to date.

### Bulk moves

The listings table supports multi-select for moving a group in one action:

1. Tick the checkbox on each active listing you want to move. The header checkbox selects
   every active listing currently shown. Drafts and ended listings cannot be selected.
2. A bulk bar appears with **Move to** (accounts in the same eBay environment that are not
   one of the selected source accounts) and **End originals on eBay** (on by default).
3. Choose a target and press **Move N listings**. Confirm the prompt.

Each selected listing goes through the same create-then-end path as a single move. The app
processes them **one at a time** to keep rate limits and source-ending order predictable, so
a batch can take a while. One failure never stops the rest of the batch. When it finishes,
a results panel lists every item with either its new eBay item id or the exact error.

Bulk rules:

- Only **active fixed-price listings** with an eBay item id are eligible.
- All selected listings should be in **one eBay environment**; the bulk bar only offers
  targets in that same environment. If a different environment is submitted directly, those
  items fail individually without blocking the rest.
- A listing already on the target account is reported as a failed item.
- The batch limit is **50 listings per action**. Run another batch for more.
- Every successful item still writes its own row to the transfer history.

### Activate, deactivate, and delete

Open a listing and use **Listing controls**:

- **Deactivate on eBay** ends the live listing but keeps the local record as `ended`.
- **Activate (relist)** calls `RelistFixedPriceItem`; eBay issues a new item id, so the
  old local row is marked `ended` and a new `active` row is stored under the new id.
- **Delete** ends a live listing first (unless you choose otherwise through the API), then
  removes the local row. eBay keeps its own ended-listing history; this app cannot erase it.

### Draft listings

A draft is a listing that exists **only in Storefront Console**. It is never sent to eBay
until you publish it, so it is safe to save half-finished work.

- **New draft** on the Listings page opens a composer for a blank listing. Pick the account,
  then fill in title, price, quantity, category, condition, pictures, item specifics,
  shipping and returns.
- **Duplicate as draft** on any listing copies its current local data into a new draft with
  no eBay item id. This is the fastest way to start from a real listing.
- The **Drafts** status filter shows only local drafts.
- Opening a draft lets you **Save draft** (local only) or **Publish to eBay**. Publishing
  saves your edits first, then calls `AddFixedPriceItem` on the draft's own account. On
  success the draft row is replaced by a normal `active` listing under the new eBay item id.
- **Delete** on a draft only removes the local row. Nothing changes on eBay.

Drafts skip transfer and revise: there is no live listing to move or revise yet. Publish
first, then use the normal move/lifecycle tools.

If the account uses business policies, the draft is published with its saved
`SellerProfiles`. Otherwise the draft's own shipping and return fields are used.

### Things that will bite you

- **eBay has no cross-account move API.** A move is create-then-end: the target gets a
  brand-new listing with a new item id, then the source is ended. If the end fails, the
  copy still exists and the warning tells you to end the source manually.
- **Revisions only work on fixed-price listings** and only change the fields the app
  sends. Auction listings need a different call and are rejected by this screen.
- **Duplicate content**: do not list the same physical item on two storefronts unless you
  can actually fulfil both. eBay's duplicate-listing policy applies across accounts.
- **Business policies**: if the target account uses them, the app must send
  `SellerProfiles` (shipping/payment/return ids). Fetch policies on the Accounts page and
  pick defaults, or eBay rejects the copy.
- **Currency**: a USD listing copied to `EBAY_GB` (GBP) will be rejected or mispriced. The
  preview warns you; convert prices yourself.
- **Categories** are marketplace-specific. A US category id usually does not exist on the
  UK site.
- **Images**: reusing `i.ebayimg.com` URLs is fastest and usually works. If eBay rejects
  them, switch to “Re-upload to target via Media API”.
- **Sandbox** item creation can be flaky. Use **Verify** first; a `25002` system error is
  usually eBay's sandbox, not your request.
- **Large accounts take time.** Sync walks every active-list page and then fetches each
  listing with `GetItem`, so a storefront with thousands of items can take several
  minutes. eBay's My eBay Selling view (and therefore `GetMyeBaySelling`) is capped at
  25,000 active listings per account; the app downloads up to that cap and warns when it
  is reached.

---

## Data and security

- `data/app.db` — SQLite database (gitignored).
- `data/.secret` — AES-256 key generated on first run if `APP_ENCRYPTION_KEY` is empty.
- Access and refresh tokens are encrypted with AES-256-GCM before being written to SQLite.
- The server binds to `127.0.0.1` only.
- `.env` is gitignored. Never commit keys.
- Deleting an account deletes its local listings (`ON DELETE CASCADE`); transfer history
  remains.

If you move the database to another machine, copy `data/.secret` too (or set the same
`APP_ENCRYPTION_KEY`), otherwise stored tokens cannot be decrypted.

---

## Project layout

```
src/
  shared/types.ts            DTOs shared by server and client
  server/
    index.ts                 Express bootstrap, browser launch
    static.ts                UI hosting from dist/ or embedded SEA assets
    routes.ts                HTTP API
    db.ts                    SQLite schema + helpers
    env.ts                   environment configuration + packaged .env loading
    crypto.ts                AES-256-GCM token encryption
    model.ts                 row types and DTO mappers
    ebay/
      endpoints.ts           sandbox/production hosts
      oauth.ts               authorize URL, code exchange, refresh
      trading.ts             Trading API client + GetItem/GetMyeBaySelling/GetUser
      pagination.ts          GetMyeBaySelling page-count parsing
      media.ts               Commerce Media API image re-hosting
      mapping.ts             GetItem → local model; local model → AddFixedPriceItem XML
      xml.ts                 parser, escaping, ordered serialiser
    services/
      accounts.ts            connect, tokens, business policies
      listings.ts            sync and local queries
      policies.ts            business-policy resolution helpers
      transfer.ts            verify/create/bulk orchestration + audit
      revise.ts              push edits to the listing's own account
      lifecycle.ts           end/relist/delete + source end on transfer
      drafts.ts              local draft create/edit/duplicate/publish
  client/
    App.tsx                  shell and navigation
    pages/                   accounts, listings, drawer, transfers
    styles.css               dark UI
scripts/
  selftest.ts                offline parser/builder assertions
  build-standalone.mjs       single-executable build (esbuild + Node SEA + postject)
```

---

## Troubleshooting

| Symptom | Cause / fix |
| --- | --- |
| Sign-in completes but no account appears | Open **Accounts → Connection diagnostics** and read the last event. `OAuth state is missing or expired` means the callback never reached this server (stale tunnel/RuName URL) or took over 15 minutes. `Connection failed` shows the token/`GetUser` error. |
| Diagnostics shows only `authorize`, never `callback` | eBay never reached this host. The RuName's Auth Accepted URL is pointing at an old tunnel host or a different machine. Update it to the current `${PUBLIC_BASE_URL}/api/auth/callback`. |
| Callback lands on the app root or another path | Newer builds forward the OAuth params to `/api/auth/callback` and log “OAuth response arrived at an unexpected path”. Fix the RuName URL to remove the warning. |
| `Wrong eBay callback URL` page | eBay reached the server, but at a path other than `/api/auth/callback`. Fix the RuName's Auth Accepted URL to exactly `${PUBLIC_BASE_URL}/api/auth/callback`. |
| `invalid_scope` on authorize | A requested scope is not enabled on the keyset. Trim `EBAY_SCOPES`. |
| `invalid_request` / redirect mismatch | `EBAY_RUNAME` is wrong, or the RuName's Auth Accepted URL does not match `PUBLIC_BASE_URL/api/auth/callback`. |
| Connection returns to the wrong address | The browser returns to the origin the connection started from. Use the app at the same host you opened, or set `APP_URL` to the UI you actually use. |
| `no password and no token` | The Trading call did not receive a user token — usually a missing/expired token or missing base scope. Reconnect the account. |
| Business policy error on create | Enable business policies for the target account, fetch policies, choose all three defaults. |
| One item in a bulk move failed | The results panel shows the per-item reason. Common causes: the listing is a draft/ended, it is an auction, it is already on the target, or the target uses business policies without defaults. The rest of the batch still runs. |
| `21919100` / category error | Category id belongs to another marketplace. Change it on the listing. |
| Price/currency error | Source and target marketplaces use different currencies. Convert the price. |
| Image error | Switch image mode to “Re-upload via Media API”. |
| Sandbox `25002` | eBay sandbox instability; retry or use Verify. |
| Account shows “reconnect” | Refresh token expired (~18 months) or was revoked. Connect again. |
| Packaged app says keys are not configured | The `.env` must be in the same folder as `StorefrontConsole.exe`, not the folder the shortcut was launched from. |
| Packaged app window closes immediately | Startup errors now keep the window open. If it still closes, check `storefront-console.log` beside the executable. |
| “Port 5174 is already in use” | Another copy or the dev server is running. Close it, or set `PORT` in `.env`. If the existing process is a working copy, the app opens it instead. |
| Packaged app opens the wrong/old UI | Another copy is already running on that port; the new launch reuses it. Close the old console window or set `PORT` in `.env`. |
| Windows SmartScreen blocks the executable | It is unsigned. Use **More info → Run anyway**, or code-sign it for distribution. |

---

## Roadmap

1. **Scheduled sync** — background refresh on an interval with rate-limit awareness.
2. **Bulk lifecycle** — end, relist, or delete many listings with per-item results.
3. **Bulk draft edits** — change price, quantity, or category across a selection.
4. **Inventory API adapter** — for accounts fully migrated to SKU-based inventory.
5. **Category + item specifics picker** — Taxonomy API `getCategorySuggestions` and
   `getItemAspectsForCategory` (the old `GetCategories` call is gone).
6. **Description editor** — templates, shared blocks, per-account branding.
7. **Multi-marketplace pricing** — currency conversion and rounding rules.
8. **CSV import/export** — bulk edits outside the UI.
9. **Tests** — real integration tests against sandbox with recorded fixtures.

---

## License

Private / unlicensed. Use at your own risk; you are responsible for complying with the
eBay API License Agreement and selling policies.
