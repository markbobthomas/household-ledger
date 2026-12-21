# Ledger Amazon Payments Sync — desktop Chrome / Edge supported; Orion iPhone paused

**Current v0.4.2 — Provisional authorizations, digital orders, and targeted search:** The owner's live search returned a D01 digital debit and refund absent from the default list. Digital order IDs are supported; titles are accepted only from the linked order's visible product evidence. Use the optional desktop **Sync & search missing amounts** button to send only unmatched amounts to Amazon's existing search field (never bank IDs, dates or names). Scheduled sync does not search amounts. Search results are not a guarantee of full history.

**Pending authorization support:** Explicit negative Pending payment rows may provide Possible Notes only to a unique pending bank transaction with the same amount and date within two days. They never establish a posted payment, refund, allocation or category. Reload the unpacked extension before use.

**v0.4.1 — Payment history reliability:** Shared month recognition; dedicated desktop history scan follows explicit next/load-more controls; missing-Note orders prioritized; coverage and new versus previous matches reported. Partial scans do not claim complete history. Refunds no longer count against the order cap. Replace/reload the unpacked extension and verify a signed-in sync. Orion remains paused.

**v0.4.0 — Combined payments:** A single explicit Amazon debit containing 2–5 order IDs can match one bank charge. Every linked order must return readable products; the resulting Note remains Possible until checked. Unclear entries report the date, visible amounts and specific reason. Use the existing purchase split editor for known amounts; product titles alone never establish cents. Download and replace/reload the unpacked extension before syncing.

**v0.3.9 — Amazon refund evidence:** The Payments scan now reads explicit *Refunded* credit rows separately from purchase *Charged* rows. A unique linked order can add an **Amazon says refunded** badge to the original Ledger purchase, even before a bank credit is identified. The badge never invents a bank deposit or reduces the budget/card statement. Ambiguous, pending, over-amount or unmatched refunds are skipped and reported in the extension's Last sync result. Existing unpacked extensions do **not** self-update; replace/reload the extension and confirm **v0.4.1** before rerunning Sync now. Full Ledger and Ledger Lite show the same source-qualified badge. Only a separately bank-confirmed refund changes net spending.

This is one free Manifest V3 extension with **two browser-specific ZIP packages and two expandable setup guides inside Ledger → Amazon purchases**. Both archives contain identical extension source files and different `INSTALL-*.txt` instructions. The download is generated from the deployed source on the private Ledger server; it is **not an Amazon order history ZIP**. The old paid TinyFish integration is legacy. **The Ledger owner confirmed desktop Chrome successfully synced Amazon product Notes.** Orion iPhone integration is paused; its older documentation is retained for reference. This does not prove that every Amazon order layout will always be readable. The extension must fail closed on incomplete payment/order evidence.

- **Orion iPhone (paused):** Open Ledger's **Orion on iPhone** steps, then download [Ledger-Amazon-Orion.zip](https://household-ledger-test.onrender.com/amazon-extension/orion.zip) from the private, signed-in Ledger service.
- **Chrome/Edge desktop (supported):** Open Ledger's **Chrome or Edge on a computer** steps, then download [Ledger-Amazon-Chrome.zip](https://household-ledger-test.onrender.com/amazon-extension/chrome.zip).
- The existing Amazon order-history **ZIP/CSV importer** in Ledger is separate, and remains the supported fallback if either extension fails.

The filenames are platform-specific so a household member can download the Chrome package now and install it later. No second extension implementation or separate bank-sync logic is maintained.

## Install on a Mac or PC

1. On your computer, download and unzip [Ledger-Amazon-Chrome.zip](https://household-ledger-test.onrender.com/amazon-extension/chrome.zip). It directly contains the `amazon-ledger` extension folder and `INSTALL-CHROME.txt` inside it. You do **not** need the full repository ZIP.
2. In Chrome go to \`chrome://extensions\` (Edge: \`edge://extensions\`), switch on **Developer mode**, select **Load unpacked**, and choose precisely the \`amazon-ledger\` folder containing \`manifest.json\`.
3. Pin **Ledger Amazon Payments Sync** using the Extensions icon in the browser toolbar.
4. Sign in to both your **private Ledger** site and [Amazon Your Payments → Transactions](https://www.amazon.com/cpe/yourpayments/transactions) in that same desktop browser profile.
5. Open **Ledger → Amazon purchases**, click **Copy this Ledger address**, open the extension, paste the address, and click **Connect Ledger**. Chrome asks to approve access to that exact private Ledger origin.
6. Click **Sync now** once. Approve Amazon.com access when Chrome asks. Desktop manual sync opens a dedicated temporary inactive Payments tab, follows supported history navigation, checks linked order details (up to 30) and uses a temporary private Ledger tab for saving matched Notes. It does not close existing Amazon tabs. No popup reopening or second click is needed. Keep both Amazon and Ledger signed in to Chrome.
7. Review the result. If it worked, you **may** enable six-hour scheduled checks. Scheduled checks operate only while that desktop browser is running; they do not run in the cloud or on an iPhone/iPad.

**Pending Amazon bank charges are eligible for provisional product Notes in desktop Chrome** when a real Amazon payment and its linked products provide a unique match. Pending authorizations are not treated as final settlements or automatically categorized. Last sync result identifies missing Notes by date, amount and private reason; reports coverage and the oldest read payment; and distinguishes new Possible matches from previously noted matches. Unreadable products, ambiguity and the linked-order cap may leave transactions unresolved. If a Note was cleared but the charge still has valid saved Amazon evidence, sync may restore it (keeping Possible labels). Handwritten Notes are never overwritten. Explicit combined-order charges require readable details from all linked orders. **Start with Sync now; don't enable automatic checks until the real Amazon page works.** Replace/reload the unpacked extension and verify v0.4.1. A successful save disables future TinyFish automatic checks; it does not cancel an agent already running.

## Orion on iPhone — experimental, file installs may silently fail

Orion iOS has preliminary Chrome/Firefox extension support and **Extensions → + → Install from File**. This desktop-written Manifest V3 Ledger extension has **not** passed a real signed-in iPhone acceptance test. If the extension is not visible in **Orion → ••• → Extensions**, the installation is **not confirmed**; do not proceed to sign-in or sync setup.

1. In Orion on iPhone, open **••• → Settings → Extensions** and enable **Chrome extensions**.
2. In Ledger's Orion guide, download [Ledger-Amazon-Orion.zip](https://household-ledger-test.onrender.com/amazon-extension/orion.zip). In iPhone **Files → Downloads**, tap it to extract the `amazon-ledger` folder. The folder includes `INSTALL-ORION.txt`.
3. In Files, find the extracted `amazon-ledger` folder. **Move the complete `amazon-ledger` folder** to **Browse → On My iPhone → Orion → Extensions**. Keep all extension files together; don't move `manifest.json` on its own. If the Orion directory is absent, launch Orion and confirm Chrome extensions are enabled, then check Files again.
4. Back in Orion tap **••• → Extensions → + → Install from File**. Select **the `amazon-ledger` folder** if the picker allows it; otherwise select `manifest.json` from inside it. **Return to Extensions and verify that Ledger Amazon Payments Sync is listed and enabled.**
5. Only if it appears, sign in to [Amazon Payments Transactions](https://www.amazon.com/cpe/yourpayments/transactions) and private Ledger in Orion. On Ledger's Amazon page select **Copy this Ledger address**. Open the extension from Orion's Extensions list, paste the address and select **Connect Ledger**.
6. Keep the Amazon Payments Transactions page visible. With your signed-in Ledger tab also open, tap **Sync now**. If the first tap opens Amazon Payments, let it finish loading; **reopen the extension and tap Sync now a second time**. On Orion iPhone, manual Sync now reads the visible page, makes bounded same-origin order-detail requests (up to eight order IDs), and sends the result to the already-open signed-in Ledger tab. Check **Last sync result** for actual **Notes saved**; an **Action needed** result is not a completed scan. If scripting or background-worker support fails, stop. **Do not enable six-hour automatic checks on an iPhone**. Use the existing ZIP/CSV importer or desktop Chrome until phone compatibility is verified.

### Update an existing Orion installation to v0.3.7

**An extension installed from files does not update automatically when Ledger's source changes.** If the extension popup doesn't show **Extension v0.3.7**, it is an older installation with the previous manual-sync routing.

1. Download a fresh [Orion extension ZIP](https://household-ledger-test.onrender.com/amazon-extension/orion.zip) and unzip it in iPhone **Files**. Replace the complete `amazon-ledger` folder under **On My iPhone → Orion → Extensions**. Do not copy only `manifest.json`.
2. If Orion does not recognize the replacement, remove the old **Ledger Amazon Payments Sync** extension in Orion's Extensions menu, then use **+ → Install from File** to install the new folder or its `manifest.json`. Removing and reinstalling the extension may erase the extension's local settings and history; it does not erase Ledger bank data.
3. Verify the popup says **Extension v0.3.7**. If the Ledger connection was reset, reconnect using **Copy this Ledger address** on your actual, bank-connected Ledger site; do not infer test/live status from the hostname.
4. Keep automatic checks **off** on iPhone. Ensure private Ledger is open in another Orion tab. From Amazon Payments, tap **Sync now** and check **Last sync result** for **Action needed** (e.g. open Payments/retry), **In progress**, **Completed** (payments read / Notes saved), **Failed**, or **Interrupted / not confirmed**. An interrupted run does not prove any Notes were saved.

### The file picker closes but nothing appears in Orion

This is a known failure pattern with file installation in Orion, independently reported to Orion's developers. The first troubleshooting priority is **the file location**: make sure `On My iPhone/Orion/Extensions/amazon-ledger/manifest.json` exists with the other extension files; files still in Downloads or iCloud Drive may not be loaded as expected. If selecting the folder fails, select its `manifest.json` where available. If neither is recognized, try the downloaded **extension-only Orion ZIP** directly in Install from File, if that picker accepts ZIP files. Do not install the whole repository ZIP. For repeated **Invalid extension** failures, Orion has also suggested removing the old package and using a freshly copied/downloaded file.

If the extension **still does not show in Orion's Extensions list**, stop. Orion's iOS API support is incomplete and a successful file-picker interaction isn't proof the extension was installed.

Sources: [Kagi official iOS extension management](https://help.kagi.com/orion/browser-extensions/ios-ipados-extensions.html), [Orion developer acknowledges missing-list installation bug](https://orionfeedback.org/d/4209-ios-is-there-a-way-to-install-chrome-extensions-in-developer-mode-ie-from-local-files-as-is-done-on-chrome-desktop/6), [third-party Orion sideload setup describing the Orion/Extensions folder](https://inspectorlab.dev/installation), [Orion known Invalid extension retry issue](https://orionfeedback.org/d/14561).

## What is actually matched

The extension starts from Amazon's **actual payment transaction rows** (date and charged amount), not order totals. It reads the associated order ID and loads a bounded number of corresponding Amazon order-details pages to look for product titles. Private Ledger compares payment amounts and dates to its own posted Amazon bank charges and rejects ambiguous ownership (for example, two bank charges with the same amount close to the same Amazon payment).

- **Possible Amazon Note:** A uniquely matched payment with a whole-order product list can contribute a clearly labeled **Possible Amazon** Note. Order-scoped products are not necessarily the exact products in a particular shipment; Ledger does not call them confirmed.
- **No guessed amounts/categories:** A payment amount is not a per-item price. This path never invents item prices, creates new source transactions, creates category allocations, or overrides handwritten Notes and manually selected categories.
- **Incomplete/empty scan:** If the Transactions list cannot be read, or linked product pages don't provide usable titles, the sync **fails without any changes**. It does not report success on a zero-row Payments screen.
- **Bounded coverage:** The loaded Transactions list is scanned, with at most eight linked order IDs for Orion foreground Sync now (30 for desktop manual or scheduled checks) and 100 parsed payment rows. Some additional payments, split shipments, refunds, digital orders and promotional-charge arrangements may remain unresolved.
- **Existing export:** Ledger's Amazon CSV/ZIP importer remains available and is preferable for full itemized pricing, split-charge categorization, and longer history. Bank/Plaid refresh is separate from Amazon sync.

## Verify a run actually updated Ledger Notes

1. In the installed extension choose **Sync now**, with automatic iPhone checks still **off**. Check the result message: **payments read** counts Amazon payment records scanned, whereas **Notes saved** counts newly saved product Notes. A successful scan with **0 Notes saved** does **not** mean any bank transaction changed; a positive Notes count means Ledger reported saving them. **Possible matches** can still be unverified product identities.
2. Open **Ledger → Transactions → Activity**, find a recent **posted Amazon charge**, and open its **Note**. Look for product details prefixed **Possible Amazon:**. A manually entered Note or a prior Amazon Note can prevent another Note from being saved; this is intentional, to protect earlier information.
3. With extension **v0.3.7**, the **Last sync result** panel shows **In progress**, **Completed**, **Failed**, or **Interrupted / not confirmed**. A completed run shows payments read, orders checked, **Notes saved**, and possible matches. A check timestamp alone proves only that an attempt started; no completed result means no Notes are confirmed. A browser interruption is never treated as a successful import.
4. In **Ledger → Amazon purchases → Details and other import options → Saved Amazon matching quality**, view cumulative matches, legacy Notes, uncertain matches and unidentified charges. These are **cumulative**, not changes from the latest run.
5. A direct check of an existing transaction's Note is the strongest confirmation. On iPhone Orion, background six-hour scheduled checks remain unverified; run **Sync now** manually instead.

## Troubleshooting

| Symptom | Action |
| --- | --- |
| Chrome won't load the extension | Choose the extracted \`amazon-ledger\` directory with \`manifest.json\`, not the full repository folder. |
| Extension says sign in to Amazon | Open Amazon Transactions in the same Chrome profile and complete sign-in or verification, then choose Sync now. |
| "No readable charges" | On Amazon Transactions, check its date filter and confirm that actual payment rows render. If Amazon changed the page, do not rerun endlessly: capture the generic error text (not your purchases) for a code fix. |
| "Products not readable" | Confirm Amazon's linked order details open normally; use ZIP import until the reader is updated. The extension does not guess from order totals. |
| Ledger session error | Sign in to the **private** Ledger website in the same browser profile. Do not enter your Ledger password into the extension. |
| Zero saved Notes | Payment rows may be valid but none may uniquely match a posted bank debit, or your Notes may already be filled. Check Ledger's actual posted purchases or use ZIP import. |
| Browser closed | Scheduled checks cannot execute. Reopen Chrome and select Sync now if needed. |
| Amazon changes its pages | Update the extension's code, download the latest ZIP, replace the existing extension files, and click Reload on \`chrome://extensions\`. An unpacked extension does **not** update itself automatically. |
| Want to disable it | Choose Turn off automatic sync in the popup. Manual Sync now remains available. |

## Security, maintenance and verification

The extension requests access only to the explicitly selected private Ledger site and Amazon.com when you approve it. The extension does not read browser cookies or persist passwords, access tokens, order titles, bank records or full CSV exports to extension storage. It stores only the selected Ledger origin, enabled flag, aggregate counts, timestamps and failure message. It posts payment/order evidence only inside the authenticated Ledger web origin, with the existing revision/CSRF controls. The private server validates every field and uses its own bank data for matching. It does not expose the user's bank records to Amazon.

Run \`node tests/amazon-browser-sync-smoke.cjs\` and \`node tests/amazon-browser-payments-smoke.cjs\` to check synthetic payment reads, authorization, conservative attribution, no duplicate notes and TinyFish disablement. The full bank/forecast core and desktop Chromium/iPhone WebKit regressions must pass before release.

**Important:** These tests use fictional Amazon markup and banking fixtures. Compatibility with the owner's signed-in Amazon account can only be established by a real owner-side Sync now. A rendered page redesign may need a later extension update. Publishing to the Chrome Web Store for automatic distribution is a separate future step; this unpacked version requires manual reload on code updates.

### iPhone stall recovery (v0.3.7)

Versions 0.3.1–0.3.2 could sit at **Opening Amazon Payments** because Orion sometimes supplies a desktop user agent to its extension service worker, accidentally selecting the hidden-tab desktop path. Version 0.3.3 makes **every manual Sync now** use the foreground path without relying on device detection. If the Payments tab isn't already visible, the extension opens it in front and records **Action needed**, rather than starting a worker that can hang. Reopen the extension **from the loaded Payments tab** and select Sync now. Keep your private Ledger signed in in a separate, already-open Orion tab; the extension reuses it rather than creating an inactive Ledger tab. If it isn't open, the extension explains what to do without claiming a successful sync.

The manual foreground path reads up to eight order details using short, same-origin reads on Amazon; unreadable orders are skipped, never guessed. Orion's extension compatibility is still experimental, so real signed-in acceptance remains to be tested. Installing v0.3.7 requires replacing the whole folder and reloading/reinstalling in Orion; the website's Render deployment alone cannot update the installed extension.

### Version 0.3.3: why the iPhone stall reappeared

Even when the popup displays the iPhone setup, an Orion background service worker may report a desktop-like user agent. Version 0.3.2 used that service-worker value to choose between foreground and hidden tabs. The owner's follow-up showed the desktop-only “Opening Amazon Payments…” stage on an iPhone, indicating the incorrect route. Version 0.3.3 always uses the foreground page for **manual** Sync now, including on desktop Chrome. Only explicitly scheduled desktop sync uses background tabs. The popup additionally labels an unchanged stage after 75 seconds as **Stalled** rather than encouraging indefinite waiting; that label never means Notes saved. Confirm a real scan on Orion and the saved Notes count before considering iPhone compatibility verified.
