# Ledger — current project handoff

**Updated:** 2026-11-30 (Pacific)  
**Repo:** [household-ledger](https://github.com/markbobthomas/household-ledger)  
**Instructions:** [AGENTS.md](AGENTS.md)  
**Complete history, preserved byte-for-byte:** [archived handoff through 2026-11-26](docs/archive/PROJECT_LEDGER_full_through_2026-11-26.md)

**Read this compact handoff first.** The archive is the exact former 1.45 MB `PROJECT_LEDGER.md`, not a deleted/reconstructed summary. Consult its relevant dated section for historical why/how; do not read or rewrite all 1.45 MB on every task. Git history also preserves all prior revisions. Future tasks append short entries here and maintain the live state below.

## Product goal and invariants

Ledger is a **calendar-first checking-balance forecaster**, not primarily a budget. It must answer what the main checking balance will be on a future day, what dated bills/deposits produce that balance, and when cash might run low.

- **One canonical expected-transaction ledger** and one balance calculator; actual bank balances and Plaid transactions are authoritative and read-only. A user edits forecasts/overrides, never bank facts.
- Forecast major recurring bills, independent alternating four-week paychecks, known transfers and linked credit-card payments. Card purchases count toward spending/card debt, **not checking outflow until payment**. Never count transfers/payments twice; uncertainty goes to Review.
- Preserve separate recurrence streams by account, payee, direction and cadence; changing one occurrence vs **all future** must be clear. Never invent a third partial-range recurrence editor.
- Default calendar-first Home and four primary tabs; use scoped, cached reporting and collapsed secondary details. Display/filter changes must not cause a 1,095-day forecast rebuild or bank fetch. See [PERFORMANCE_ARCHITECTURE.md](PERFORMANCE_ARCHITECTURE.md).
- Treat the next 90 days of **main-checking liquidity** as the primary safety horizon. Everyday variable purchases are deliberately excluded from the authoritative checking projection. The AI report may estimate uncertain spending separately; never silently merge it into bank-cash forecasts.
- All categories need a home; user overrides control manual categorization. Owner-defined category rules: Groceries = food/drinks and delivery fees; Dining = restaurants/takeout/coffee; Insurance = insurance premiums plus protection plans/deductibles, excluding health premiums (Healthcare); Subscriptions = digital services only; mixed Costco/Target/Walmart purchases use the predominant category.
- Expose important warnings first and secondary explanations on demand, with evident edit controls, legible spacing, and fast phone/tablet operation.

## Product interfaces: Ledger Lite (Lite) and full Ledger

- **Ledger Lite** (shorthand: **Lite**) names the existing mobile-first household categorization page and its concluding expandable Budget view. The full application remains **Ledger** (the advanced financial management interface). The name is a user-interface distinction, not a fork of financial records or calculation rules.
- Preserve the stable permanent /categorize share URL and /categorize/manage owner manager. Existing share tokens are intentionally limited to the current categorization, personal-note editing and spending Budget scope (including category/Note correction on existing posted and pending Budget purchase lines). They do not authenticate someone into full Ledger or grant access to bank balances, account controls, budget targets or forecast management.
- **Current Lite:** One-at-a-time uncategorized review plus the existing expandable monthly Budget. Posted and pending Budget purchases show a short saved Note preview beside the **merchant-priority** label (truncate note first, never shorten short names such as Amazon to A…) and open an inline category/Note editor by tapping their full transaction row (no separate Edit button); expected forecast entries remain read-only. Plaid's verified pending-to-posted link migrates those edits to the posted charge; unmatched replacements must not be guessed. Full and Lite switch at the top; the signed-in owner can open Lite without a sharing token, and sharing/revocation controls remain in Lite. Advanced bill scheduling, checking-balance planning, AI analysis, settings and diagnostics stay in full Ledger. Both use the same private authoritative accounting, revisions and conflict checks.
- **Lite review contract (PR #790):** Skip is a fixed-position, bottom-of-screen action: it only moves to the next purchase, not a stored decision or separate skipped state. Refresh always restarts the current uncategorized queue, including purchases passed over; categorization and note saves persist. At the end of a pass use the same Refresh action; do not add a separate skipped-item review flow.
- **Lite header (PR #792):** The top bar has only the Ledger Lite name and a direct Full Ledger link. The one-line review heading shows the uncategorized count, with no repetitive introduction. The signed-in owner can manage sharing from a small link below the content; this link is not exposed to shared-link recipients.
- Further increasing scope, especially financial balances, older-month history or account activity beyond the currently shared Budget, requires an explicit privacy/access design. PR #786 first allowed correcting posted purchases; PR #895 explicitly adds pending-purchase category/Note corrections only, without granting access to bank account controls or forecast management. Do not extend this scope implicitly. Never duplicate transaction or budget logic. Both interfaces should remain coherent on desktop and mobile; "Lite" is a UX choice, not a separate physical app.

## Deployment, privacy and safety

- **Public GitHub repo.** Use only fictional test records and aggregate descriptions. Do **not** put private banking values, transaction identifiers, passwords, secrets, category-sharing tokens or real financial exports in this file or public tests.
- Existing private Render/Plaid server uses encrypted state, separate forecasts and encrypted analysis/session files. Never change live disk paths, persistent storage, encryption key, institution connections, authentication, infrastructure or production bank state without specific approval and verified preconditions.
- A **merged PR**, public GitHub Pages publish, passing checks and **private Render live deploy** are four distinct facts. Verify existing private service deploy and read-only `/healthz` full SHA independently; do not infer live deployment from merge or a demo publish. See [DEPLOYMENT_STATUS.md](DEPLOYMENT_STATUS.md).
- Use a focused branch and checked PR. For banking/server code, run mandatory core banking/forecast CI; add Chromium/iPhone WebKit checks for changed UI/interaction. Merge only on passing relevant checks. Update this compact file with actual results.
- After each Ledger task update **Current state / Next action** and append one concise dated entry under **Recent decisions and releases**. Archive older entries when the active document approaches ~40 KB, retaining a stable link and chronological history. Avoid rewriting an ever-growing full historical snapshot for each prompt.

## Current state / Next action

**2026-11-30 — Broader household palette options VERIFIED LIVE:** [PR #946](https://github.com/markbobthomas/household-ledger/pull/946) replaced near-duplicate swatches with 12 noticeably differentiated pinks, 12 muted greens, and 12 varied reserved accent colors. Blush/Forest/Lavender defaults remain. Every previously offered value still validates if saved and appears as a *Previously saved* swatch; changing one color never silently overwrites the others. Exact PR head `6e86584c904bb0b7315b8dc7c6f23aa2faecfb94` passed [core financial checks #46465176921](https://github.com/markbobthomas/household-ledger/actions/runs/46465176921) and [desktop Chromium/iPhone WebKit #46465177036](https://github.com/markbobthomas/household-ledger/actions/runs/46465177036). Merged main `aa2f9af7e5dd51127176eec6a8987eac45d84213` confirmed **live** on the existing private Render service (deploy `dep-dc6qgpjrjlhs738um2u0`, 2026-11-30 16:47:16 UTC); [GitHub Pages publish #46465747290](https://github.com/markbobthomas/household-ledger/actions/runs/46465747290) separately passed. Only allowlisted theme values and cached script URLs changed; banking, forecasting, budgets, Lite permissions, service settings and live source data are unchanged. **Next:** on an authenticated household device, reload Full → Settings and check preferred swatches; previously installed app icons may be OS-cached.

**2026-11-30 — Household color pickers VERIFIED LIVE:** [PR #945](https://github.com/markbobthomas/household-ledger/pull/945) added 12 calm pastel pinks, 12 softer forest greens, and 12 reserved future-accent choices to Full Settings. Allowlisted selections persist in the encrypted household preferences, update Full and Lite shared CSS and house icons, and bypass forecast recalculation; lighter pink text shades were darkened for readability. Exact tested feature head `048af491197e34350b4b7a9e0c622b8eefe0a482` passed [core financial CI #46459609081](https://github.com/markbobthomas/household-ledger/actions/runs/46459609081) and [desktop Chromium/iPhone WebKit CI #46459609246](https://github.com/markbobthomas/household-ledger/actions/runs/46459609246). Merged `main` SHA `e1d34ad99795e04eefa724256aeedc0485489c76` is confirmed **live** on the existing private Render service (deploy `dep-dc6q39brjlhs738tq7e0`, 2026-11-30 16:18:09 UTC). The third accent remains unused. **Next:** verify selected theme on actual Full/Lite household devices after reload; a previously installed Home Screen icon may remain OS-cached. GitHub Pages publication is not inferred from this Render verification.

**2026-11-30 — Full Budget now actually matches Lite's compact mobile layout, VERIFIED LIVE:** User screenshots exposed major presentation mismatch after PR #935: old report CSS still absolutely positioned target/overage figures and stretched/centered category cards despite new markup; cached JS/CSS versions made updates less predictable on iPhone. [PR #938](https://github.com/markbobthomas/household-ledger/pull/938) corrected the actual Full Budget hierarchy to left-aligned category + right-aligned spent, inline monthly target and pink overage, full-width colored progress, then a blue expandable `View N transactions` link. It retains Full's extra expected/bank breakdown and all note/refund/full-row editor functionality, reorder, month/account filters and unchanged source/prediction math. `index.html` now bumps both `planner.css` and `planner.js` asset URLs to invalidate Safari caches. The exact tested PR head `1c648d925362ff2eae8a1944a8b575e01c1d9277` passed [core financial CI #46435341346](https://github.com/markbobthomas/household-ledger/actions/runs/46435341346) and [all desktop Chromium/iPhone WebKit browser tests #46435341379](https://github.com/markbobthomas/household-ledger/actions/runs/46435341379), including new geometry and compact card height checks. Merged main `bd65a1fa07a534edab4b08ba17754bf5a59d33e0` is verified **live** on private Render (2026-11-30 14:10:05 UTC) and its separate [GitHub Pages publish #46435846477](https://github.com/markbobthomas/household-ledger/actions/runs/46435846477) succeeded. **Next:** review actual authenticated Full Budget on Safari after reload; don't claim bank data values from fictional browser fixtures. An overlapping older-main [PR #939](https://github.com/markbobthomas/household-ledger/pull/939) must not be merged without reconciliation against this live release.

**2026-11-29 — Full Budget upgraded to Lite parity, VERIFIED LIVE:** [PR #935](https://github.com/markbobthomas/household-ledger/pull/935) merged as `1fc0f92b5d72f82b7dcb8ad0e4ecaa0454afa072`, after tested head `3c55c7d1db48a4877d56df159f0e7e90f22db2ec`. [Core financial CI #46376927466](https://github.com/markbobthomas/household-ledger/actions/runs/46376927466) and [desktop Chromium/iPhone WebKit CI #46376927537](https://github.com/markbobthomas/household-ledger/actions/runs/46376927537) passed. Private Render deploy `dep-dc6inf59el5s73dntfd0` reports the exact merge SHA **live** (2026-11-30 07:55:13 UTC). Full Spending → Budget now shows Lite-style readable category cards, prominent amount, shared green/pink progress and 💥 for over-budget categories, full-row tappable bank transactions with personal Note preview, exact date, account nickname, pending/posted/expected state, refund badge, and Full's detailed category and Note editor. Newly saved Notes refresh in the open Budget without recalculating accounting. Existing Full month/account filters, category manager, reorder, purchase-month refund attribution, planning and bank source data are unchanged. [Public Pages publish #46377354764](https://github.com/markbobthomas/household-ledger/actions/runs/46377354764) also completed successfully for the exact merged SHA; it is verified separately from Render. **Next:** compare real Full/Lite presentation and check any account-specific discrepancy without modifying financial facts.

**2026-11-29 — Ordinary bank-credit refund matching MERGED (private Render deploy pending verification):** [PR #933](https://github.com/markbobthomas/household-ledger/pull/933) merged as `5c2c0f4fd6f2d5aa87aa8404ccfa7ad0b0cb86e8`, after exact head `889257c696418c4ca57f961bc49de10f59ce4f9d`. [Core banking/forecast CI #46361429238](https://github.com/markbobthomas/household-ledger/actions/runs/46361429238) and [desktop/iPhone WebKit CI #46361429246](https://github.com/markbobthomas/household-ledger/actions/runs/46361429246) passed. Incoming bank credits now match unique prior same-account, same normalized merchant and amount/date evidence on **checking/savings as well as credit cards**, including checking credits bank-coded `TRANSFER_IN` without a refund descriptor. Transfers, payment settlements, ambiguous duplicate amounts and cross-account candidates remain protected; no private bank history edited. Amazon extension data is **not required**. **Next:** verify exact private Render live SHA separately, and inspect real bank credit if the user's purchase still has no badge; do not claim a particular card refund is matched without private evidence.

**2026-11-29 — Amazon credited refund badges MERGED (public/private deploy statuses separate):** [PR #929](https://github.com/markbobthomas/household-ledger/pull/929) merged as `9ce0acb3ab5f5b27b2f388ce1c5617cb9937a92b` after exact checked head `376217350afa39cc4bf5cf603002cefb534739cc`. [81-script core banking/forecast CI #46358708575](https://github.com/markbobthomas/household-ledger/actions/runs/46358708575) and [desktop Chromium/iPhone WebKit CI #46358708514](https://github.com/markbobthomas/household-ledger/actions/runs/46358708514) passed. Reconciled concurrent PR #930 purchase-month Budget refunds; preserved its code. Extension **v0.3.9** now reads Amazon *Refunded* credit rows; strictly identified original purchases display **Amazon says refunded** across Ledger/Lite with no fake bank transaction or premature spending netting. Existing unpacked extension MUST be replaced/reloaded and Sync now rerun; real refund attachment is not verified until actual Amazon/browser and Ledger bank history are inspected. [GitHub Pages publish #46359010556](https://github.com/markbobthomas/household-ledger/actions/runs/46359010556) passed for exact merged PR #929 release SHA; private Render live commit remains unverified and is not inferred from GitHub Pages. **Next:** verify release/Render SHA and check authenticated real Amazon scan's matched/unmatched refund diagnostics.

**2026-11-29 — Amazon credited returns (validation pending):** Earlier refund-descriptor PR #925 could not change a purchase badge unless a bank refund was separately present and uniquely matched; the desktop Amazon extension v0.3.8 explicitly discarded positive “Refunded” rows. This change adds strict credited-refund parsing, authenticated idempotent order-to-bank-purchase evidence matching, distinct “Amazon says refunded” badges across full Ledger/Lite, pending-to-posted preference migration and source-transaction preservation. Only credible unique order associations are marked; initiated returns, ambiguous orders, and unknown bank credits are not treated as bank settlements. **No change to spending, budget, statements or cash balances without the actual bank credit.** Requires installing/reloading extension v0.3.9 and re-running a signed-in Payments scan; previous installs do not auto-update. **Next:** pass mandatory core and browser CI, merge PR, verify public Pages and private Render separately, and check real Amazon transaction coverage. Screenshots alone cannot authenticate/import a particular order without a matching bank charge.

**2026-11-29 — Purchase-month refund Budget correction MERGED, CI verified:** [PR #930](https://github.com/markbobthomas/household-ledger/pull/930) merged as `89f440d3b66b9425f33a6f8fa79acf280e3a06fd`. Exact tested PR head `00b75b2b4cb752373a5e36cb4f97ae5768d08f29` passed [banking/forecast CI #46358052340](https://github.com/markbobthomas/household-ledger/actions/runs/46358052340) and [desktop Chromium/iPhone WebKit #46358052347](https://github.com/markbobthomas/household-ledger/actions/runs/46358052347). Full Budget, Lite and Spending recap attribute verified refunds to original purchase month/category; bank-recorded dates, Activity, card statements and forecasts are unchanged. Private Render live SHA is **unverified**: the app /healthz was inaccessible externally and the Render workspace has not been confirmed. **Next:** independently verify Render deploy, then confirm the owner's observed budget after refresh without exposing real transaction details in the public repository.

**2026-11-29 — Amazon refund alias CI and public release VERIFIED:** The exact PR #925 tested head `ae26d277f247b2f27602f070da1b263e60a6c88c` passed [core banking/forecast CI #46355374622](https://github.com/markbobthomas/household-ledger/actions/runs/46355374622) and [desktop/iPhone browser CI #46355374560](https://github.com/markbobthomas/household-ledger/actions/runs/46355374560). [GitHub Pages publish #46355568859](https://github.com/markbobthomas/household-ledger/actions/runs/46355568859) passed for merged PR #925 SHA `85ef95d152c1dab378dd5bb77b2a9662fee02434`. Subsequent handoff [PR #927](https://github.com/markbobthomas/household-ledger/pull/927) was merged. **Private Render live commit remains unverified**, and an Amazon-confirmed refund still cannot be inferred if the bank did not send the credit. **Next:** independently verify private Render deployment, review the actual card credit and original purchase, then address Amazon refund evidence ingestion in [issue #926](https://github.com/markbobthomas/household-ledger/issues/926).

**2026-11-29 — Amazon bank-refund merchant aliases MERGED (private deployment unverified):** [PR #925](https://github.com/markbobthomas/household-ledger/pull/925) merged as `85ef95d152c1dab378dd5bb77b2a9662fee02434` after exact tested head `ae26d277f247b2f27602f070da1b263e60a6c88c`. [Core financial CI #46355374622](https://github.com/markbobthomas/household-ledger/actions/runs/46355374622) passed all 80 financial regression scripts. [Desktop Chromium/iPhone WebKit CI #46355374560](https://github.com/markbobthomas/household-ledger/actions/runs/46355374560) and public Pages release were still running when checked; existing private Render live SHA could not be verified in this session. Same-card unique amount/date merchant credits can now link across Amazon retail bank aliases; ambiguous credits remain Review and no source rows are rewritten. This is NOT evidence a particular refund reached Plaid or is reflected in Ledger. [Issue #926](https://github.com/markbobthomas/household-ledger/issues/926) tracks the remaining Amazon extension refund-recognition gap. **Next:** check the actual bank feed privately for the credit and purchase before claiming specific return resolved; separately verify private Render deploy and finish Amazon-credited/refund-ingestion work.

**2026-11-29 — Amazon retail refund alias reconciliation (CI pending):** Account for different Amazon retail purchase/credit bank descriptors when pairing refund credits to their original purchase. Only the same card, unique prior purchase and verified amount/date can produce a refund badge; ambiguous generic credits remain in Review. This is not evidence that an Amazon-issued refund has reached Plaid. Browser extension still reads purchase charges, not Amazon returns; bank-feed missing refunds cannot be created. **Next:** run required core financial CI, merge checked PR, and independently confirm deployment before claiming live remediation.

**Earlier 2026-11-29 Ledger state / deployment records:** [Archived verbatim](docs/archive/PROJECT_LEDGER_2026-11-29_older_current_state_handoff.md).

## Reference map

- [README.md](README.md): current architecture and canonical ledger
- [ACCOUNTING_MODEL.md](ACCOUNTING_MODEL.md): posted/card/transfer invariants, historical stage boundaries
- [PERFORMANCE_ARCHITECTURE.md](PERFORMANCE_ARCHITECTURE.md): selective client/server cache invalidation
- [DEPLOYMENT_STATUS.md](DEPLOYMENT_STATUS.md): source vs Pages vs Render verification
- [BACKUP_RECOVERY.md](BACKUP_RECOVERY.md): encrypted backup and isolated restore
- [AI_ANALYSIS_PRODUCT_BRIEF.md](AI_ANALYSIS_PRODUCT_BRIEF.md): AI outlook goals and evidence standards
- [docs/ledger-release-roadmap.md](docs/ledger-release-roadmap.md): completed releases 1–3
- [Full historical handoff archive](docs/archive/PROJECT_LEDGER_full_through_2026-11-26.md): every prior dated note and status, unchanged

## Recent decisions and releases

### 2026-11-30 — Wider visual separation for theme choices

The 12-per-color Settings choices now vary visibly in lightness and hue, preserving the calmer pastel/forest theme goal. All 36 previously selectable values stay on the approved list only for existing saved choices; their legacy swatches are offered if actively selected so upgrades never alter saved household colors. No bank/forecast/budget changes. See [theme maintenance](docs/BRAND_PALETTE.md); CI/merge/deployment statuses recorded above.

### 2026-11-30 — Three household palette selectors

Settings gains 12 pinks, 12 forest greens and 12 future-accent swatches (reserved, unused). Default: Blush/Forest/Lavender. Colors save as private household metadata, drive CSS and dynamic PWA house icons consistently in Full and Lite, and do not trigger forecast recomputation. [PR #945](https://github.com/markbobthomas/household-ledger/pull/945) passed the core and desktop/iPhone browser suites, was merged, and was verified live on Render. See [theme maintenance](docs/BRAND_PALETTE.md) and release details under Current state.

### 2026-11-29 — Full Budget information and visual parity with Lite

Updated Full Budget category cards with readable category totals, green/pink progress, over-budget 💥 and actual/expected details. Expanded rows now show original bank merchant, personal Note, date/status/account and refund labels; tapping any bank row opens Full's existing transaction editor. Newly saved Notes update the visible preview. Both financial and Chromium/iPhone tests passed; Render verified live. [PR #935](https://github.com/markbobthomas/household-ledger/pull/935).

### 2026-11-29 — Bank-only refund identification without Amazon

Normalized unique same-account purchase/credit matching now covers card and cash accounts. Bank-provided `TRANSFER_IN` by itself does not block cash refunds; actual money movement pairing takes precedence, duplicates go to Review. No Amazon extension dependency or fictitious refund entry. [PR #933](https://github.com/markbobthomas/household-ledger/pull/933).

### 2026-11-29 — Verified purchase-month refund attribution release

PR #930 merged after the exact source head passed banking/forecast and Chromium/iPhone WebKit checks. Source purchase/category linking is shared by Full, Lite and recap. Actual bank records, payment timing, cash projections and unmatched credit safety were not changed. Private Render runtime remains separately unverified; confirm actual user Budget only after live SHA validation.

### 2026-11-29 — Attribute verified merchant refunds back to original Budget purchase

For one uniquely linked source purchase, the credit reverses that expense in the purchase's Budget month and category (Full, Lite and recap), including cross-category, partial and later-month credits. Keep the original and refund as separate bank activity, visible with their observed dates and refund badges; no bank record, account balance, card statement or forecast is edited. Preserve ambiguous and unmatched credits for existing review rather than guessing a purchase. PR #930 release verification pending.

### 2026-11-29 — Pending credit-card payment received in Statements

One uniquely linked bank-pending checking debit fulfills its corresponding expected card statement immediately, even when the bank's available-balance hold is incomplete. Present **Received · pending**, its bank-observed date and amount, not **Not confirmed** and not an invented posted issuer credit. Keep future statement cycles, posting metadata and no-double-count checking safeguards. PR #922 passed the mandatory banking suite and desktop/iPhone browser checks and reached verified live Render deployment.

### 2026-11-29 — Account for verified external recurring bank transfers

Use canonical one-to-one bank-to-bill matches to distinguish a confirmed outside expense from a generic bank-classified transfer. Pending is provisional, posted is actual; do not duplicate the matching expectation. Same reporting evidence is used by Full and Lite, without modifying Plaid records or forecasts. This complements the already merged universal due-month safeguard in PR #916.

### 2026-11-29 — General Budget obligation completeness

When a known payment passes its due date, retain its monthly Budget amount under Expected until a displayed forecast or verified counted bank charge takes over. Apply to all saved expense schedules and one-offs, not a mortgage-only merchant name; never treat a generic transfer as proven paid. Keep one economic expense per occurrence, preserve pending uncertainty, and use the same calculation in Full and Lite. No bank-source or checking-balance changes.

### 2026-11-29 — Shared editable pink and green, brighter neon pink

One canonical `brand-palette.css` controls the brightened saturated pink and original mint green for all active interfaces, Budget bars, badges and branding. Derived darker text colors keep contrast; financial-danger red and neutral/blue navigation retain their separate meanings. Static home-screen PNGs are generated repeatably from the same CSS values; the bank server serves them dynamically from source, preserving signed-out Lite access and icon identity. See [brand-color maintenance](docs/BRAND_PALETTE.md). Core and desktop/iPhone browser checks required before merge.

### 2026-11-29 — Use house with Budget-green dollar sign everywhere

The approved glossy pink house replaces the earlier pink bank as Full and Lite's shared branding. The green dollar mark matches the Budget under-target bar (#8BDCAB). Cache-bust PNG icon and manifest URLs for Home Screen installs, add same artwork to auxiliary owner pages, and preserve separate Lite identity and sharing boundaries. No banking or spending logic changes; release status is tracked in Current state.

**Older 2026-11-29 Lite/visual/refund releases:** [Archived verbatim](docs/archive/PROJECT_LEDGER_2026-11-29_older_lite_ui_refund_release_notes.md), including all original dated entries.

**Earlier November 29 desktop Chrome/Amazon release notes:** [Archived verbatim](docs/archive/PROJECT_LEDGER_2026-11-29_recent_desktop_amazon_tail.md), with the original four release entries preserved intact.

**Older November 29 Amazon integration releases:** [Archived without content changes](docs/archive/PROJECT_LEDGER_2026-11-29_older_amazon_extension_history.md). The full scan and Orion/Chrome release history is preserved there.

**Archived 2026-11-26 entries:** [Chronological release notes](docs/archive/PROJECT_LEDGER_updates_2026-11-26.md). All original entries are preserved in that archive; the latest decisions remain below.

**Earlier releases (Nov 27):** [Mortgage/payment reconciliation and card-calendar releases archived verbatim](docs/archive/PROJECT_LEDGER_2026-11-27_early_releases.md). Subsequent decisions follow.

**Earlier 2026-11-27 decisions:** [Initial Amazon/AI design and categorization agreements, archived verbatim](docs/archive/PROJECT_LEDGER_2026-11-27_initial_ai_and_amazon_decisions.md).

**Earlier 2026-11-27 category / Amazon cloud research:** [archived verbatim](docs/archive/PROJECT_LEDGER_2026-11-27_early_amazon_notes.md).

**Earlier 2026-11-27 TinyFish initial setup and release notes:** [archived verbatim](docs/archive/PROJECT_LEDGER_2026-11-27_tinyfish_early_setup.md).

Earlier 2026-11-27 TinyFish setup, API and cost-policy decisions are preserved **verbatim** in [the early November 27 release archive](docs/archive/PROJECT_LEDGER_recent_2026-11-27_early.md). More recent entries remain below.

Archived 2026-11-27 decisions: [November 27 recent-decision archive](docs/archive/PROJECT_LEDGER_recent_2026-11-27.md). Every dated entry was preserved before being condensed here.

Older 2026-11-28 Amazon/TinyFish records and mobile experiment history are preserved verbatim in [the historical archive](docs/archive/PROJECT_LEDGER_2026-11-28_payment_first_tail.md).


### Shared transaction recurring disclosure
Bank history and forecast transaction editors now keep recurring controls collapsed by default using the same native disclosure. Ordinary transaction fields and occurrence actions remain visible. Dedicated repeating-plan editors remain unchanged. No forecast or bank accounting logic changed.


### Lite expanded transaction account
Show the source account/card display name inside expanded editable Budget transactions, including pending and split charges. Read-only label; no account identifiers or balance data added, and no accounting changes.


### Lite account nickname parity
Expanded Budget transactions resolve the same saved accountNicknames setting as Full, keyed by the source account ID; bank display name and masked suffix are fallback only. No financial changes.
