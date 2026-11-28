# Ledger Amazon Payments Sync — desktop Chrome / Edge

**Preferred Amazon integration:** Free, locally installed Manifest V3 browser extension. The old paid TinyFish integration is legacy; Ledger's Amazon purchases page promotes this extension. **Real signed-in Amazon acceptance is not yet verified.** The extension intentionally fails closed if Amazon changes its page or does not expose actual payment rows and linked products.

## Install on a Mac or PC

1. Download and unzip the [current Ledger source ZIP](https://github.com/markbobthomas/household-ledger/archive/refs/heads/main.zip). You need the \`browser/amazon-ledger\` folder inside the extracted directory.
2. In Chrome go to \`chrome://extensions\` (Edge: \`edge://extensions\`), switch on **Developer mode**, select **Load unpacked**, and choose precisely the \`browser/amazon-ledger\` folder containing \`manifest.json\`.
3. Pin **Ledger Amazon Payments Sync** using the Extensions icon in the browser toolbar.
4. Sign in to both your **private Ledger** site and [Amazon Your Payments → Transactions](https://www.amazon.com/cpe/yourpayments/transactions) in that same desktop browser profile.
5. Open **Ledger → Amazon purchases**, click **Copy this Ledger address**, open the extension, paste the address, and click **Connect Ledger**. Chrome asks to approve access to that exact private Ledger origin.
6. Click **Sync now**. When Chrome asks, approve access to Amazon.com. This reads the currently visible Amazon payment transaction list and up to 30 linked order details, then tries to match payment records to existing posted Amazon bank charges.
7. Review the result. If it worked, you **may** enable six-hour scheduled checks. Scheduled checks operate only while that desktop browser is running; they do not run in the cloud or on an iPhone/iPad.

**Start with Sync now; don't turn on automatic checks until the real Amazon page works.** A successful save automatically disables future TinyFish **automatic** checks in the private Ledger backend; it does not cancel a TinyFish Agent already running. You can also turn TinyFish off manually in the legacy section of Ledger → Amazon purchases.

## Orion on iPhone — experimental only

Orion iOS has preliminary Chrome/Firefox extension support and **Extensions → + → Install from File**, but the current Ledger extension was written and tested for **desktop Chrome/Edge only**. Installing it does not prove that its Manifest V3 service worker, scripting, permission requests or temporary-tab flow works on iPhone. **Do not assume automatic background synchronization runs on iOS.** No compatible signed-in phone run has been tested.

For a cautious owner-side attempt:

1. In Orion for iPhone, open **••• → Settings → Extensions** and enable Chrome extensions.
2. Download and unzip the [Ledger repository ZIP](https://github.com/markbobthomas/household-ledger/archive/refs/heads/main.zip) in the iOS **Files** app.
3. Back in Orion select **••• → Extensions → + → Install from File**, then browse to the extracted \`household-ledger-main/browser/amazon-ledger/manifest.json\`. Orion has also described support for standalone extension ZIPs; if manifest selection fails, use **Files → long-press amazon-ledger folder → Compress** and select that extension-only ZIP (not the ZIP containing the entire repository).
4. **Only if Orion installs and opens the extension**, sign into Amazon Transactions and private Ledger in Orion, connect the Ledger website address and attempt **one manual Sync now**.
5. Stop on any missing-API, permissions, authentication or blank-scan error. Do not enable six-hour automatic checks; mobile background service workers cannot be assumed to operate continuously. Use the proven desktop path or the existing ZIP/CSV import if the phone attempt fails.

References: [Kagi's official iOS extension guide](https://help.kagi.com/orion/browser-extensions/ios-ipados-extensions.html); [Orion's file-installation discussion](https://orionfeedback.org/d/936-install-from-file-for-extensions/20). This guidance is **not** an iOS compatibility claim or a released iOS build.

## What is actually matched

The extension starts from Amazon's **actual payment transaction rows** (date and charged amount), not order totals. It reads the associated order ID and loads a bounded number of corresponding Amazon order-details pages to look for product titles. Private Ledger compares payment amounts and dates to its own posted Amazon bank charges and rejects ambiguous ownership (for example, two bank charges with the same amount close to the same Amazon payment).

- **Possible Amazon Note:** A uniquely matched payment with a whole-order product list can contribute a clearly labeled **Possible Amazon** Note. Order-scoped products are not necessarily the exact products in a particular shipment; Ledger does not call them confirmed.
- **No guessed amounts/categories:** A payment amount is not a per-item price. This path never invents item prices, creates new source transactions, creates category allocations, or overrides handwritten Notes and manually selected categories.
- **Incomplete/empty scan:** If the Transactions list cannot be read, or linked product pages don't provide usable titles, the sync **fails without any changes**. It does not report success on a zero-row Payments screen.
- **Bounded coverage:** Only the currently visible Transactions list is scanned, with at most 30 linked order IDs checked per run and 100 parsed payment rows. Some additional payments, split shipments, refunds, digital orders and promotional-charge arrangements may remain unresolved.
- **Existing export:** Ledger's Amazon CSV/ZIP importer remains available and is preferable for full itemized pricing, split-charge categorization, and longer history. Bank/Plaid refresh is separate from Amazon sync.

## Troubleshooting

| Symptom | Action |
| --- | --- |
| Chrome won't load the extension | Choose the inner \`browser/amazon-ledger\` directory with \`manifest.json\`, not the full repository folder. |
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
