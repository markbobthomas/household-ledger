# Ledger — archived recent decisions, November 27, 2026

The dated entries below are preserved byte-for-byte from `PROJECT_LEDGER.md`; the current handoff links to this archive.

### 2026-11-27 — Amazon run duration and report quality investigation (docs only)

Observed a completed signed-in TinyFish run that took several minutes and used fewer than the Agent's default 150 steps; no second paid run was initiated. Provider declared completion, but numerous item-level prices were nonpositive, which violates the strict Ledger cloud import schema and requires the fail-closed `invalid-report` outcome. The server polls every three minutes; the Amazon owner page does not auto-refresh status, so 'in progress' can persist until reload. No runtime changes, no private transaction details recorded. Private Render status and owner UI outcome are not independently verified. Follow-up only on explicit request: redesign extraction for valid per-item prices and improve progress display without weakening exact matching or retry controls.

### 2026-11-27 — Owner-confirmed Amazon run failure (investigation only)

The on-page status confirms the first standard Agent run was recorded and Ledger paused due to invalid returned item prices, with the daily no-repeat limit working. Examined current cloud parser, order-price matcher, and server fail-closed path: incomplete/unverified item rows are rejected before application and do not mutate bank transactions. Recommend fixing extraction accuracy and enforcing exact-match-only acceptance, not relaxing amount checks or retrying at cost without changes. No app/runtime code, paid provider action or bank data change in this task; no regression tests required for docs-only investigation. Private Render deployment remains unverified.

### 2026-11-27 — Amazon partial-price and prior-run recovery source fix (checks pending)

Improved the cloud Agent prompt and nullable item-price schema after an actual completed report contained many zero prices and out-of-window orders. The parser now excludes unpriced *order groups* but can retain uniquely verified priced orders; ambiguous price/date overlaps fail closed. Per-target scan markers are written only for exact matches; incomplete reports pause scheduled work. The owner can recheck a recent previously completed run from the same saved profile through read-only TinyFish run retrieval without launching a new paid Agent, while keeping authorization and bank-source immutability. Client run status refreshes while active. Source/tests/docs staged for CI on `fix/tinyfish-unpriced-order-replay-20261127`; no provider run or live bank write, private Render deployment unverified.

**2026-11-27 — Post-merge verification:** Verified #838 merged, core CI and desktop/iPhone browser CI successful. No paid TinyFish run started by the change, no credentials, live bank records, or private Render infrastructure touched. The connected Render account has no confirmed selected workspace; existing private Render deployment and `/healthz` SHA remain **unverified**, not claimed live. Only a read-only owner-triggered recheck after verified deployment can establish whether the prior provider result contains a safe exact match; ambiguity still fails closed.

### 2026-11-27 — Order-level verified Note recovery for incomplete Amazon receipts (checks pending)

Owner reports no unambiguous priced-order match after free replay. Read-only inspection of the previously completed provider result found a subset of unpriced orders with consistent positive order totals. New source supports single-shipment, unique exact-total + close-date **Notes only**, with explicit competition/duplicate/unknown-total guards. Item allocations and automatic categories remain forbidden for this source, preserving all bank originals and paid-run caps. Fictional unit/replay regressions and docs added, release still under tests; private Render and any actual live matching unverified.

### 2026-11-27 — Completed order-total Notes recovery release and live verification boundary

[PR #840](https://github.com/markbobthomas/household-ledger/pull/840) merged; core banking/forecast and desktop Chromium/iPhone suites green on the final source. The owner-approved prior run was read only, not rerun. New match requires unique same-shipment order total and posted bank charge with no competing historical charge/order; preserves item-level price uncertainty and prohibits auto-categorization. Compact handoff archived superseded current-state snapshots verbatim. Only the Render sandbox test service was visible to the connected workspace, so the **private live deployment remains unverified**. The owner may recheck the stored completed result after deployment; no claim that this particular charge matched.

### 2026-11-27 — Practical manual confirmation for still-unmatched Amazon charges (implementation under review)

Owner reported no safely verified match after the fixed read-only replay. Rather than weakening price/date matching or charging for more browsing, added a collapsed owner-only order-candidate review sourced from the previously completed TinyFish result. User selection must explicitly confirm products; the write is Note + owner evidence/scan marker only, never Plaid or category. Empty/unknown candidates keep the manual ZIP fallback. Banking, browser and source CI are pending on the feature branch; no provider Agent run, live bank change or infrastructure modification was made.

### 2026-11-27 — Owner confirmation release verified on GitHub; private deployment not independently confirmed

[PR #842](https://github.com/markbobthomas/household-ledger/pull/842) merged, with core banking/forecast and desktop Chromium/iPhone tests green. Source confirms owner-only previous-run candidate GET and explicit Note/evidence-only POST; no live Amazon Agent started, source bank rows unchanged, no category or item-cost inference. This avoids repeating futile free replays for absent details. Existing Render connection shows only a test sandbox, not the private production service; production `/healthz` SHA and an actual owner-selected product Note remain unverified. The owner can review the remaining charge in Ledger after private deploy and must personally confirm the matching product.

### 2026-11-27 — Explained Amazon confirmation requirement (no application change)

Reviewed live merged cloud matching and owner-review code. The user asked why an owner must press “I verified”; explained that title/date proximity is insufficient to assert a specific Amazon settlement, and a click without checking the order adds no independent proof. Proposed, but did not implement, future automatic clearly marked `Possible Amazon` Notes where supported and narrow review only for genuine ambiguity. No TinyFish Agent call, bank edit, runtime change, tests or private Render deployment occurred. Documentation-only PR merges this design explanation.

### 2026-11-27 — Amazon connection is valid; recover useful product Notes automatically (checks pending)

Read-only provider inspection found a completed signed-in Amazon browser run with observed product titles, but missing line-item/order prices. Root cause is the strict cloud matcher suppressing all tentative Notes and treating partial pricing as a failed check. Added bounded Possible Notes, safe no-category/no-allocation evidence, scanned dedupe and accurate verified vs tentative status; a previously paused completed result is fetched once automatically by the upgraded private server (GET only, no paid run), with paid schedule never silently re-enabled. Fictional unit/server/replay regression tests, docs and owner correction support updated. Test/merge/deploy remain separate and to be verified.

### 2026-11-27 — Automatic Amazon recovery fully tested and merged (private deployment unverified)

[PR #845](https://github.com/markbobthomas/household-ledger/pull/845) merged after both mandatory banking/forecast and Chromium/iPhone browser workflows passed on the final tested code. Source enables clearly tentative product-name Notes from observed order dates and documented totals, preserves exact-match category/allocation rules, avoids a second paid Agent for the same charge, and rechecks an existing completed run once after deployment via read-only GET. Owner manual confirmations remain optional for correcting uncertain candidates; existing Notes/categories and source Plaid data protected. Render connector exposes only the fictional sandbox, so private production deployment and the owner’s actual unmatched bank charge remain unverified. No new billable TinyFish request started.

### 2026-11-27 — Diagnose disabled Amazon Check now and an inspected charge without product Notes (implementation pending)

User reports a recent posted Amazon debit with no product Note and a disabled Check now after enabling automatic updates. Root cause confirmed in front-end disable predicate and server's paused/off-only free replay, plus treating complete unmatched results as a global paid-sync failure. The fix preserves the strict paid-run caps, shows the exact blocker on click, distinguishes uninspected new charges from already inspected charges lacking Notes, allows read-only completed-run replay for the latter, and prevents duplicate unattended paid scans. No real Amazon purchase identity or production deployment is claimed; tests and merge pending.

### 2026-11-27 — Amazon Check now finished and source-verified (private deploy unverified)

[PR #847](https://github.com/markbobthomas/household-ledger/pull/847) merged after green banking/forecast and Chromium/iPhone CI on final source head. Selectable Check now explains paid caps, can use a free completed-run GET for previously inspected charges missing product Notes, and never silently starts a duplicate paid browser. Valid complete reports leave automatic updates at the owner's chosen setting; unnoted charges remain visible in a separate count and manual order file fallback. The connected Render workspace exposes only a fictional sandbox, not the private bank app. The owner's specific product Note still requires live verification.

