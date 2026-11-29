# Amazon → Ledger browser sync: reliability audit
**Date:** 2026-11-29 (Pacific)  
**Status:** Research and code audit; **no extension implementation changed in this review**.  
**Scope:** Version 0.3.3 on current `main`, the existing authenticated Ledger Amazon import endpoint, Orion on iPhone, desktop browser alternatives, and Amazon's consumer-facing data access.

## Decision

**NO-GO for claiming reliable hands-off Amazon sync on Orion iPhone.** The extension's code and synthetic tests have not established that the real signed-in Amazon Payments and Order Details flows can run through Orion iOS WebExtension APIs and deliver saved Notes. Repeated user-visible stalls (earlier versions) are real-world negative acceptance evidence, even though v0.3.3 corrects one routing defect. Do not release further symptom-specific patches as if they demonstrate end-to-end reliability. Keep the existing manual Amazon ZIP/CSV import as the supported baseline; treat the extension as experimental. Consider desktop Chrome/Edge as the only candidate extension target until live acceptance is demonstrated.

This is a viability judgment, **not a measured probability of failure**, and it does not claim that v0.3.3 has failed a live signed-in test.

## Architecture actually implemented

Manual `Sync now` in `browser/amazon-ledger/popup.js` requests optional Amazon host permission then sends `LEDGER_AMAZON_CHECK_NOW` using `chrome.runtime.sendMessage`. `background.js` persists a started status, queries the current and all open tabs, checks for a separately open authenticated Ledger tab, loads `payment-scraper.js` with `chrome.scripting.executeScript`, executes a second injected function to parse the visible Amazon Payments DOM, then up to eight per-order `chrome.scripting.executeScript` calls that fetch order-details HTML in the Amazon tab and run `scanOrder` on a `DOMParser` document. It foregrounds a Ledger tab, injects an authenticated read of `/api/ledger/amazon-review` and a revision-protected POST to `/api/ledger/amazon-browser-import`, and finally persists aggregate status/counts in extension-local storage. Desktop *scheduled* checks still use inactive tabs and up to 30 orders.

The server in `pilot/server.cjs` uses `pilot/amazon-browser-payments.cjs` validation, server-authoritative bank transactions, conservative matching and an encrypted Note overlay. It does not create new bank transactions, invent prices, or edit source Plaid records; whole-order titles remain **Possible**. Fictional server tests demonstrate authorization, idempotence, category override protection and duplicate-safe Notes. This backend boundary is a relative strength.

## Findings and proof level

| Severity | Issue | Evidence | What remains unknown |
| --- | --- | --- | --- |
| **Critical** | Unsupported iOS extension assumptions | Orion officially labels iOS Chrome/Firefox extensions preliminary, with limited APIs and incomplete compatibility. Reported iOS extension issues include background unresponsiveness, executeScript failures after suspension, network requests, and incorrect active-tab recognition. | Exact API compatibility for the installed Orion version, this extension, and a live Amazon session |
| **Critical** | A long multi-step workflow still resides in an MV3 service worker | `background.js` awaits many extension APIs, page-script executions, page fetches, tab activation, and final server POST in one `onMessage` task. Chrome documents service-worker idle and per-request termination limits. Apple and Orion have nonpersistent / resource-constrained extension lifecycles. | Whether Orion terminates this particular worker midway, even if the user keeps the popup/phone active |
| **Critical** | Tests do **not** exercise real Orion or Amazon | `tests/amazon-orion-foreground-smoke.cjs` replaces `chrome.tabs`, `chrome.scripting`, storage and permissions with always-successful mocks, and returns invented `rows`, order titles and a successful server payload. Chromium/iPhone WebKit CI exercises Ledger's site UI, not Orion's extension runtime or Amazon's signed-in DOM. | Every real-browser and real-account integration step |
| **High** | Dynamic Amazon Payments layout may no longer expose expected fields | `payment-scraper.js` requires exactly one visible USD amount, one date and one conventional order ID in a bounded set of DOM containers. Amazon forum participants specifically reported changed Transactions-page order-link behavior on 2026-11-02. | Whether current signed-in Amazon Payments DOM contains the exact transaction-level fields the parser requires |
| **High** | Order-details extraction is especially brittle | The manual path `fetch`es `/gp/your-account/order-details?orderID=...`, parses returned HTML without executing page JavaScript, requires the order ID in document text, then looks for a short list of product-link selectors. It quietly converts any network, sign-in, layout or injection error to `[]`. | Whether those GET pages return full static product data, a JS shell, verification page, or a different mobile layout |
| **High** | Mobile automatic checks can still accidentally use background tabs | v0.3.3 makes **manual** checks independent of user agent. `schedule()` and `autoRun()` still rely on the service worker's `IS_IOS` UA check; `popup.js` mobile guard uses UA plus screen/touch heuristics. | Whether Orion's UA/touch environment could allow previously enabled auto mode on iPhone; user screenshots showed auto mode OFF |
| **High** | Timeout is not an end-to-end deadline | `MAX_RUN_MS` is checked only between awaits, not while a final Ledger import or extension API is unresolved; `bounded` races a timer against a promise but does **not** cancel the underlying operation. The 75-second Stalled UI is a label, not cancellation. | Whether a run can continue or silently save after the visible timeout or worker interruption |
| **Medium/high** | Completion evidence is only local to the extension | `lastRunStatus` lives in `chrome.storage.local`; no durable server-side run ID or post-interruption reconciliation exists. A server save may have occurred even if the reply was lost. `runStatus()` can mark a prior unreturned run interrupted. | Actual transaction-level Notes saved when a popup/worker stops before acknowledging |
| **High (coverage)** | Payment and item attribution are inherently incomplete | Only the currently visible Payments list and first eight unique order IDs in a manual run are checked; refunds, multiple payment methods, gift cards, digital charges, and split shipments are skipped or at best order-scoped. Amazon documents separate shipment charges; whole-order titles cannot identify items in each settlement without shipment-level evidence. | Expected Notes coverage and accuracy on actual bank/Amazon history |
| **Medium** | Browser permissions and tab selection are additional dependencies | `manifest.json` needs `activeTab`, `scripting`, `storage`, `alarms` and optional Amazon/Ledger host access; manual flow uses `tabs.query({})`, URLs of other tabs and cross-tab script injection. Orion has reported incorrect current-tab recognition and extension API regressions. | Whether URL disclosure, `tabs.update`, host permission, injection and message response all work together in Orion |
| **Medium** | Installation/updates are error-prone | Installation from a complete source ZIP and manually replacing files is not a reliable update mechanism. Popup version confirms packaged files but not a live worker's capabilities, permission state or successful execution. | Whether any specific install retained stale worker state or permissions |
| **Medium** | Strict server validation limits useful older data | `pilot/amazon-browser-payments.cjs` rejects payments older than ~47 days, missing titles, nonstandard IDs, refunds, and mixed/ambiguous evidence. This protects correctness but also means a perfect browser scan may legitimately save zero Notes. | Actual eligible, unmatched posted charges at the time of execution |

### Distinguish symptoms

- A UI stage `Opening Amazon Payments…` is generated by the old/background path in v0.3.2 and the **scheduled desktop** path in v0.3.3, not the v0.3.3 **manual foreground** path. This strongly suggests wrong routing or stale prior status, not proof of exactly why Orion did so.
- `Foreground scan: reading visible Amazon Payments…` means routing succeeded, **not** that the parser found any rows.
- `Read N payments` means some charge-shaped rows were parsed; it does not prove correct order IDs, title identity, or bank ownership.
- `Completed, Notes saved: 0` means Ledger acknowledged processing but did not add Notes.
- `Completed, Notes saved: N` is stronger, but a spot-check of actual posted Amazon transaction Notes is required; whole-order attribution remains Possible.
- `Interrupted/not confirmed` cannot reliably distinguish no write from a write whose response was lost. Prefer server-side, idempotent reconciliation over guesses.

## Platform and data-source findings

1. **Orion iOS:** Kagi's official documentation says support is preliminary and APIs are limited. Reports on Orion's issue tracker document background-worker extension failures, executeScript errors following app suspension, broken background requests (with some versions subsequently fixed), and stale tab identity. These are reported regressions across builds, not proof every bug is unfixed today.
2. **MV3 design:** Chrome's own service-worker documentation describes normal idle termination after ~30 seconds, API/event limits and the need to persist state, while Apple's Safari iOS extension guidance requires nonpersistent background execution. Long extension messages that only respond after many navigation and fetch operations are structurally fragile on a mobile browser.
3. **Amazon page:** Amazon's official help directs customers to Your Transactions to match bank amounts/dates and explicitly explains order splitting across shipments. A Nov 2026 Amazon customer discussion reports a changed Transactions interface, including altered link behavior. The actual authenticated DOM cannot be inspected here and must be captured/tested with owner permission and privacy-safe tooling.
4. **Official APIs:** Amazon's Selling Partner Orders API serves seller-authorized workflows, not an ordinary US personal-shopping-history sync. Amazon Data Portability is a real OAuth-based API, but Amazon's published marketplace scope currently lists selected **European** markets and does not establish US consumer shopping-data coverage. Neither currently supplies a verified, low-friction US household API replacement.
5. **User-controlled export:** Amazon support has described requesting account order data through privacy/data-request features; Ledger already supports ZIP/CSV uploads (up to 79 MB) with matching and manual-review safeguards. This requires a manual download and does not promise every bank settlement is itemized, but avoids Orion's extension runtime entirely.
6. **Third-party products:** A late-2026 Firefox add-on advertises itemized charge mapping, but currently lists zero reviews and `amazon.com` as beta. It cannot responsibly be assumed to solve Orion iOS compatibility, accuracy or privacy without separate validation.

## Options compared

| Path | Reliability judgment | Tradeoff |
| --- | --- | --- |
| Amazon account-data ZIP/CSV → Ledger importer | **Best supported current fallback** | Manual/periodic; archive and reconciliation limits still require review |
| Desktop Chrome/Edge extension with foreground manual sync | **Candidate, not yet proven on real Amazon** | Chrome API compatibility is stronger than Orion iOS; Amazon layout remains unofficial and subject to change |
| Orion iPhone MV3 extension in current form | **No-go for automatic/reliable production claim** | Many unverified browser APIs + long service-worker lifecycle + mutable Amazon UI |
| Simpler iPhone user-initiated export/share workflow | **Worth prototyping if mobile is essential** | Reduce cross-tab/worker dependencies; still need an accepted way to obtain real payment data |
| Dedicated Safari web extension packaged as an iOS app | **Possible engineering route, not a shortcut** | Requires native app/Xcode signing, user installation and acceptance tests; does not eliminate Amazon scraping or iOS lifecycle limitations |
| Official Amazon Data Portability API | **Not a verified US-market option** | Current documented marketplace scope focuses on listed European markets, plus onboarding/security requirements |
| Email receipt or generic order-total matching | **Not acceptable as authoritative bank settlement evidence** | Split settlements, tax, refunds, gift cards and partial deliveries cannot be safely inferred from order totals |

## Required go/no-go validation before another version is called “fixed”

**Gate A — Orion API compatibility probe with no real bank writes.** On the actual installed Orion/iPhone and an authenticated Amazon tab, separately test and time (1) storage read/write, (2) host permission, (3) `runtime.sendMessage`, (4) `tabs.query` active/all + URL access, (5) `scripting.executeScript` file and function injection, (6) same-origin GET of a known order details page with signed-in cookies, (7) `tabs.update` to an already-open Ledger tab, and (8) Ledger revision GET only. Report pass/fail + stage duration to the user. Abort on unsupported APIs rather than attempting a real import.

**Gate B — Amazon evidence validation, read-only.** With owner consent, verify the *current* authenticated Payments DOM and order detail structure, **without** copying product names, order IDs, payment amounts or credentials into public GitHub. Run a redacted parser fixture with positive and negative cases. Explicitly distinguish accessible charge date, amount, order ID, payment type, linked products, and shipment allocation. Zero unreadable fields may be guessed.

**Gate C — End-to-end controlled import.** Before any save, show a review of exact number of parsed charges, title-bearing order details, eligible posted bank charges, possible matches, and would-write Notes. Then perform one authorized, idempotent save. Server should return a stable run ID, saved count and per-transaction outcome without exposing raw bank details to extension storage. On any interrupted acknowledgment, query the server by run ID before concluding no Notes were saved.

**Gate D — Reliability acceptance.** Exercise repeated manual runs after popup close/reopen, locking/unlocking phone, Orion restart, session expiry, network interruption, Amazon no-rows view, changed layout, split orders, no matched bank charges, and failed/slow Ledger POST. Require actual tested success and correct zero-save/error reporting, not only mocked CI. Validate data correctness separately from scan completion. No automatic background iPhone runs unless the browser explicitly demonstrates supported persistent execution and user approves.

**If Gate A or B fails, stop the Orion approach** instead of further patches. Preserve the working ZIP importer and prioritize a tested desktop-first or simpler user-controlled mobile import.

## Sources reviewed (public)

- Orion official iOS extensions: https://help.kagi.com/orion/browser-extensions/ios-ipados-extensions.html
- Orion extension API coverage: https://help.kagi.com/orion/browser-extensions/webext-api-coverage.html (interactive coverage table; current per-method status not independently extracted)
- Orion release notes: https://orionbrowser.com/updates/orion-iOS-release-notes.html
- Orion extension lost after background: https://orionfeedback.org/d/12041-browser-extensions-become-unresponsive-after-returning-from-background
- Orion extension background request regression/fixes: https://orionfeedback.org/d/11848-extension-background-requests-doesnt-work/10
- Orion wrong active tab: https://orionfeedback.org/d/6368-closing-a-tab-causes-the-extension-to-recognize-the-wrong-page-or-tab/3
- Chrome MV3 lifecycle: https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle
- Chrome MV3 scripting: https://developer.chrome.com/docs/extensions/reference/api/scripting
- Chrome extension message passing: https://developer.chrome.com/docs/extensions/develop/concepts/messaging
- Apple Safari iOS extension guidance: https://developer.apple.com/documentation/safariservices/optimizing-your-web-extension-for-safari
- Apple WebExtensions packaging: https://developer.apple.com/documentation/safariservices/safari-web-extensions
- Amazon identify an Amazon charge / split orders: https://digprjsurvey.amazon.com/csad/help/node/GSNBBJP63SM65UDB?theme=light
- Amazon customer discussion of Nov 2026 changed payment link: https://www.amazonforum.com/s/question/0D5at000010p9WDCAY/digital-charge
- Amazon user data-request help (historical staff): https://www.amazonforum.com/s/question/0D54P00007pD53gSAC/where-can-i-find-my-order-history-for-the-year-that-gives-me-the-actual-breakdowns-did-they-take-the-feature-away-and-if-so-who-can-i-complain-to
- Amazon Data Portability scope/location: https://developer.amazon.com/docs/amazon-data-portability/overview
- Amazon seller SP-API authorization: https://github.com/amzn/selling-partner-api-postman/blob/main/Postman%20Collections/orders-processing-and-management.json
- New Firefox itemization extension (unproven): https://addons.mozilla.org/en-US/firefox/addon/itemized/

All public documentation must remain generic. No private transaction data, screenshots, order identifiers or credentials belong in this report.
