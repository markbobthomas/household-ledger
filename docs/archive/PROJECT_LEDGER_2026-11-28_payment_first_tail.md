### 2026-11-28 — TinyFish missing payment details: verified diagnosis, no code change

A read-only completed-run inspection, current goal and Amazon help show order-title extraction was partly successful, but the original prompt explicitly barred viewing payment details while Ledger needs shipment-level settlement data. Documented proposed read-only payment-first pilot, separated totals, noninvented prices and unchanged paid-run safeguards in `docs/AMAZON_CLOUD_SETUP.md`. No new TinyFish run, bank edit or live deployment.

### 2026-11-28 — Implement Amazon payment-first matching, safe manual validation gate

User authorized switching the TinyFish reader from Amazon orders to Amazon **actual payment transactions**. Source now has read-only payment-first goal/schema/parser, exact charge/date matching with one-to-one ownership, conservative product-scope labels, and no item-price/category guesses. Existing login and legacy read-only replay preserved; scheduled paid browsing held pending one verified owner-approved pilot while existing costs/limits remain. Added fictional privacy/settlement/match tests and desktop/iPhone UI acceptance. Docs revised; CI, merge, private deployment and paid pilot not yet verified. Older November 27 records archived verbatim above.

### 2026-11-28 — Payment-first Amazon release source-verified and merged

[PR #850](https://github.com/markbobthomas/household-ledger/pull/850), merge `e822a47b0dd3053f3fc4df878f7847ba1b38a572`, passed mandatory banking/forecast CI #46155182478 and desktop Chromium/iPhone WebKit CI #46155182423 on final exact tested source `f94652323a307e09bad47b2967904b66282e6dce`. New payment-transaction-based browser extraction is **manual-first**; automatic paid checks remain held until one explicitly approved successful private pilot, without changing bank facts or category/Note overrides. Legacy read-only replay continues working. **Private Render live deployment and actual bank charge matching remain unverified** (no confirmed production workspace in this chat). The earlier requested code and compact project history are merged; new paid TinyFish Agent starts: zero from this task.

### 2026-11-28 — No payment-first TinyFish run yet; source vs live result clarified

The owner reported no change after PR #850. Read-only connected TinyFish history contained only the earlier completed **Orders** extraction; no payment-first Agent result was available. The merged payment-first source is intentionally manual-first: auto paid checks remain held pending an explicitly approved first successful pilot, and previous cached order data cannot gain absent settlement facts. Amazon's official transaction-history guidance confirms the actual-amount → linked-order path. Live private deployment not verified. Documentation corrected; no code change, paid run or bank mutation.

### 2026-11-28 — Repair no-visible-result Amazon Check now and still-unverified tentative Notes

The connected TinyFish activity showed no new payment-first run after owner pressed Check now; actual private backend reason remains unknown. Audited server/UI and found silent lost outcome after refresh plus a zero-eligible-target trap when every unsettled charge already had a **Possible Amazon** Note. Code now returns clear started/skipped/blocked feedback and eligible counts, permits manual review of unmodified cloud-created Possible Notes, and promotes them only on unique actual payment-to-shipment product proof; handwritten edits, categories and bank facts protected. Fictional regression checks added; validation/merge/deploy pending. No TinyFish paid Agent starts initiated.

### 2026-11-28 — PR #853 source merged with green privacy/forecast and browser checks

Merged [PR #853](https://github.com/markbobthomas/household-ledger/pull/853), merge `76d7fcc7c8514920a9bb6a705bf52207291efc39`. Exact PR head `47fe3924f08ce838d27eacb34e583737c09333da` passed core banking/forecast CI #46157639167 and desktop Chromium/iPhone WebKit UI CI #46157639228. Check now retains clicked action outcome after refresh; status exposes eligible count; manual first payment check can upgrade intact provider-created Possible Notes only on verified payment-to-product evidence; preserves original banking facts and owner Notes/categories. Existing TinyFish history had no new payment-first run and actual private server blocker was not observable; private Render deploy and real-item Note remain UNVERIFIED. No paid Agent or private bank mutation performed.

### 2026-11-28 — Real payment-first Agent returned zero transactions; extraction hardening pending CI

Read-only connected TinyFish history confirmed one signed-in **payment-first** run finished but returned an empty `payments` array despite earlier nonempty Orders evidence. Legacy server incorrectly labeled this “no fully priced orders,” paused under `empty-report`, and pinned the empty result over prior useful report. Source now detects `empty-payments`, holds paid schedule, retains last usable pinned run, reports zero observed charge rows and instructs Agent to check Amazon's dynamic Payments date/filter and alternate on-site navigation before claiming completion. No bank overlay changes, no new Agent run or private deployment verification. Docs/tests updated; PR/checks pending.

### 2026-11-28 — PR #855 payment-first empty report failure closed out in source

[PR #855](https://github.com/markbobthomas/household-ledger/pull/855) merged SHA `819058597501cda0631bf916d84e400055e8436c` after green core banking/forecast #46160909068 and desktop/iPhone #46160908968 on exact final head `9ece0ef82e5051a7b5994e7eedc89ebf7763b825`. An actual provider run had zero observed payment rows despite sign-in claim; improved goal retries Amazon account navigation and filters and fails closed if still empty. Private server now distinguishes empty payment result and retains previous useful pinned run and paid limits; UI labels zero/possible/status accurately. No new paid TinyFish run, bank mutation or verified private Render deployment; live extraction still needs a separately consented test after rate limits and deployment verification.

**2026-11-29 — Orion payment sync stall follow-up:** User's v0.3.1 iPhone sync remained at “Opening Amazon Payments” and later reported interruption; no Notes save confirmed. Changed the v0.3.2 mobile workflow to avoid inactive Amazon/Order/Ledger tabs; action-needed status is distinct from successful completion. Desktop workflow and matching safeguards remain unchanged. Real Amazon acceptance remains unverified pending owner reinstall.
