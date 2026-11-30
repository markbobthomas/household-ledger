# Ledger — current project handoff

**Updated:** 2026-11-29 (Pacific)  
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

**2026-11-29 — Universal Budget bank-payment reconciliation VERIFIED MERGED (Render not independently verified):** [PR #919](https://github.com/markbobthomas/household-ledger/pull/919) merged as `193af413c119f1f1efee915a2b281f7171d842d1` on exact tested head `a8b1f4dd68794d62db0fb945c68976e1c115081c`. Mandatory [banking/forecast/reconciliation CI #46346970522](https://github.com/markbobthomas/household-ledger/actions/runs/46346970522) and [Chromium/iPhone WebKit UI CI #46346970503](https://github.com/markbobthomas/household-ledger/actions/runs/46346970503) both passed. Extends the merged due-month safeguard [PR #916](https://github.com/markbobthomas/household-ledger/pull/916): all saved expense categories use a one-to-one canonical bill-bank match, so outside ACH expenses labeled bank transfers count under their confirmed category as pending (provisional) or posted (actual); the matching expected expense is suppressed without double counting. All other due, scheduled one-off, missed and ambiguous expenses retain the safe expected Budget reserve; own-account transfers, card repayments, source bank facts, bank transaction dates and checking forecasts are unchanged. Both Full and Lite use the same accounting. **Next:** verify private Render deploy exact SHA (workspace not selected for this connection and public `/healthz` inaccessible), then check a refreshed Budget. The unrelated first-pending bank-date modification in former PR #918 is not part of this merged change.

**2026-11-29 — Universal due-month Budget coverage MERGED (live deployment unverified):** [PR #916](https://github.com/markbobthomas/household-ledger/pull/916) merged as `1e6ba4d839f954035dba65061f05895455bf0295` (tested head `1b506c77a0aace35be5e91aaff9b7f5742be8666`).  Full Ledger and Lite now use one reporting-only coverage helper for confirmed recurring and saved one-off expenses. A past-due schedule remains expected in the selected current-month Budget until an actually displayed forecast or one uniquely matched, already counted bank charge replaces it. An unclassified/ambiguous bank transfer does not erase Budget usage; confirmed manual categorization can settle a unique same-account, date-and-amount match. Linked account/card payments, skipped or rescheduled expenses, non-current months and other accounts remain excluded. Uses guarded original cadence when the editable next date has advanced. Bank facts, checking forecast, privacy scope, and provider connections are unchanged. Mandatory banking/forecast, parity and reconciliation [CI #46346189157](https://github.com/markbobthomas/household-ledger/actions/runs/46346189157) and desktop Chromium/iPhone WebKit [CI #46346189250](https://github.com/markbobthomas/household-ledger/actions/runs/46346189250) both passed for the exact head. GitHub merge and `main` SHA verified. Private Render /healthz could not be accessed externally and no Render workspace was selected in this session; do not claim the new commit is live until its exact SHA is confirmed on the private service. Next action: verify private Render deployment, then check that November's known scheduled expenses are fully represented as either expected or bank-accounted after a refreshed Budget load.

**2026-11-29 — One-source neon pink and green VERIFIED LIVE:** [PR #913](https://github.com/markbobthomas/household-ledger/pull/913) merged as `ae504c3e7bc4fe6fab2a420d96e3ba8038e794e7`; checked head `c12962eb99547734d95a5c7f44f7b877293b165e` passed [core banking/forecast CI #46336710468](https://github.com/markbobthomas/household-ledger/actions/runs/46336710468) and [desktop Chromium/iPhone WebKit #46336710462](https://github.com/markbobthomas/household-ledger/actions/runs/46336710462). Private Render deploy `dep-dc6dbg29lscs738c8u90` independently confirmed **live** for exact SHA at 2026-11-30 01:48:28 UTC. All Full/Lite screens reference only editable `brand-palette.css` (neon pink `#FF0A9F`, mint green `#8BDCAB`), with darker colors derived for readable text. Fixes former Full Budget blue/red overrides; house PNGs and Lite manifest are generated from the CSS palette at runtime. Blue navigation, red risk/error state, bank data, forecasts and Lite share access remain unchanged.

**2026-11-29 — Pink house + Budget-green dollar icon VERIFIED LIVE:** [PR #910](https://github.com/markbobthomas/household-ledger/pull/910) merged as `680ce3b6978cd1ffd75947ae7c7c43e0e0953870`; tested head `f6d382f3d985a56e5e7c51dac11c756fe5ad1b5b` passed mandatory core banking/forecast CI [#46317946143](https://github.com/markbobthomas/household-ledger/actions/runs/46317946143) and desktop Chromium/iPhone WebKit CI [#46317946078](https://github.com/markbobthomas/household-ledger/actions/runs/46317946078). Private Render deploy `dep-dc6af5dbedkc73fijqrg` independently confirmed **live** for the exact merge commit at 2026-11-29 22:31:41 UTC. Shared full/Lite glossy pink house logo and Home Screen/favicon PNGs at 180/192/512 pixels feature mint dollar `#8BDCAB`, with versioned URLs and the same art on login, analysis, Amazon import and bank connections. Lite shared links and private bank/forecast/accounting permissions are unchanged. Physical iPhone shortcut refresh has not been separately observed.

**2026-11-29 — Pink bank Home Screen icon VERIFIED LIVE:** [PR #907](https://github.com/markbobthomas/household-ledger/pull/907) merged as `6b6aad299372eec994b1dd721c8e86e1c66640d2`; tested head `2a69c654ed85fe624671aba71cabc32b7f582c9b` passed core CI #46315486626 and Chromium/iPhone WebKit CI #46315486578. Existing Render deploy `dep-dc6a38jrjlhs739qfpbg` independently confirmed **live** for matching merge SHA at 22:06:05 UTC. Full Ledger and shared Lite use the hot-pink bank PNG (180/192/512), distinct install identities, and Lite's link-specific URL is preserved by omitting a fixed start URL. No bank state changed; a physical iPhone Home Screen install still requires real-device confirmation.

**2026-11-29 — Refund indicators VERIFIED LIVE:** [PR #905](https://github.com/markbobthomas/household-ledger/pull/905) merged as `8914dff3681ee0727aaf4cb36036daf05b4d5a76`; checked head `db197bbb` passed core CI #46314138620 and desktop Chromium/iPhone WebKit CI #46314138631. Existing Render service deploy `dep-dc69scjrjlhs739q8dmg` independently reported **live** at 21:51:18 UTC for the matching merge SHA. `/healthz` was inaccessible to public web fetch; separate endpoint check unavailable. Refund flags are derived only (no bank, forecast, category or net-spending mutation).

**2026-11-29 — Lite Budget merchant name priority VERIFIED LIVE:** [PR #903](https://github.com/markbobthomas/household-ledger/pull/903) merged as `5ecdab4351213d15afb74027ba7e83b296a2af51`; exact tested PR head `df3b7eda5340170f566492ba4a85a39a45f8163e` passed [banking/forecast CI #46313047654](https://github.com/markbobthomas/household-ledger/actions/runs/46313047654) and [desktop Chromium/iPhone WebKit CI #46313047586](https://github.com/markbobthomas/household-ledger/actions/runs/46313047586). Private Render deploy `dep-dc69mp3rjlhs739q1gng` independently verified **live** for exact merged SHA at 2026-11-29 21:39:11 UTC. A long Note can no longer squeeze short merchant names like Amazon into A…; only optional note preview ellipsizes. Browser checks measure real rendered text width on desktop/iPhone. No bank data, API, budget arithmetic or permissions changed.

**2026-11-29 — Lite Amazon note prefix cleanup VERIFIED LIVE:** [PR #901](https://github.com/markbobthomas/household-ledger/pull/901) merged as `a395e44a4f913c8650f0e6aa3100ab8d83834626`; exact tested head `45347513876ba3330fe2f0259a6dacf877fe77a7` passed [banking/forecast CI #46312279945](https://github.com/markbobthomas/household-ledger/actions/runs/46312279945) and [desktop Chromium/iPhone WebKit CI #46312279944](https://github.com/markbobthomas/household-ledger/actions/runs/46312279944). Private Render deploy `dep-dc69j30473hc73bhg41g` independently confirmed **live** for exact merge SHA at 2026-11-29 21:31:42 UTC. Lite transaction note details, Budget note previews, and edit fields hide the leading “Possible Amazon:” phrase but preserve item names and underlying canonical evidence; saving other fields does not rewrite an unchanged Note. No backend, banking, Amazon matching, forecasts or permissions changed.

**2026-11-29 — Lite Budget Note previews and anchored Skip VERIFIED LIVE:** [PR #899](https://github.com/markbobthomas/household-ledger/pull/899) merged as `1bafcda5f7c904e81c04dcc5936b4f42a95943f4`. Exact PR head `e84682ced8fb2dec41a33b323227aa7da03e915d` passed [banking/forecast CI #46311375581](https://github.com/markbobthomas/household-ledger/actions/runs/46311375581) and [Chromium/iPhone WebKit CI #46311375585](https://github.com/markbobthomas/household-ledger/actions/runs/46311375585). Private Render deploy `dep-dc69e70473hc73bhak5g` independently confirmed **live** for the exact merge commit at 2026-11-29 21:21:21 UTC. Lite's Budget shows a one-line ellipsized saved Note inline beside each merchant; the full Note stays editable on row tap. Removed redundant possible-Amazon warning while preserving actual product clues. Skip/Refresh remain anchored to viewport bottom across different cards, safe area and scrolling. No banking, spending math, permissions or API changes.

**2026-11-29 — Ledger Lite full-row editing VERIFIED LIVE:** [PR #897](https://github.com/markbobthomas/household-ledger/pull/897) merged as `2dbab6ec717261be696294240813845afe852a40`; exact head `56392c0d3e0c56999ad0517e2f20ac46b05def2d` passed banking/forecast CI [#46310219960](https://github.com/markbobthomas/household-ledger/actions/runs/46310219960) and Chromium/iPhone WebKit CI [#46310219915](https://github.com/markbobthomas/household-ledger/actions/runs/46310219915). Existing private Render service independently confirmed live for that merged commit via deploy `dep-dc698putlv9c73a5u2b0` at 2026-11-29 21:09:26 UTC. Over-budget 💥 now precedes the category amount; every posted/pending bank transaction row is a full-width tappable/keyboard-accessible editor with one expansion at a time, no separate Edit button. Expected expenses remain read-only. No backend, banking, budget-math or privacy-scope changes.

**2026-11-29 — Ledger Lite pending-editor and pink warning VERIFIED LIVE:** [PR #895](https://github.com/markbobthomas/household-ledger/pull/895) merged at `db6be2ed92dc7fb21b8b61fdba9e1acd34454613`. The exact tested PR head `baed804ab0250e622379e0cf4f64dd4520a9341d` passed [banking/forecast CI #46309084810](https://github.com/markbobthomas/household-ledger/actions/runs/46309084810) and [desktop Chromium/iPhone WebKit CI #46309084809](https://github.com/markbobthomas/household-ledger/actions/runs/46309084809). Private Render deployment `dep-dc692vi9lscs7387os00` independently confirmed **live** for the exact merge SHA at 2026-11-29 20:57:03 UTC. Lite now uses saturated `#f02e8c` over-target bars and a 💥 beside over-budget amounts. Posted and pending bank purchases permit scoped category/Note edits, including note-only uncategorized edits; expected forecast entries stay read-only. Open Budget groups persist through save. Actual bank amounts, linked accounts and full Ledger calculation logic unchanged; pending-to-posted preference transfer uses only explicit provider-linked IDs.

**2026-11-29 — Ledger Lite budget palette VERIFIED LIVE:** [PR #893](https://github.com/markbobthomas/household-ledger/pull/893) merged at `4551abc67ae2852bc3e463f1113b2fa3a6ea0cfa`; banking/forecast CI [#46306126158](https://github.com/markbobthomas/household-ledger/actions/runs/46306126158) and desktop Chromium/iPhone WebKit CI [#46306126207](https://github.com/markbobthomas/household-ledger/actions/runs/46306126207) both passed on tested head `5c311ad2f51b50d2bd033c6dbd77598030eddd42`. Private Render deployment `dep-dc68k7g473hc73bgbtl0` independently confirmed **live** for merge SHA at 20:25:40 UTC. Under-budget progress meters are pastel green `#8bdcab`, over-target meters pastel pink `#f58cbd`; no budget arithmetic, account authority or full Ledger styling changed. Public `/healthz` HTTP confirmation was unavailable via web; Render status and SHA are verified.

**Older November 29 desktop Chrome and Orion release/status records:** [Verbatim archived entries](docs/archive/PROJECT_LEDGER_2026-11-29_desktop_extension_status_before_universal_budget.md); newer Budget accounting release notes remain above.

**Prior v0.3.3 / reliability audit records:** [Preserved verbatim](docs/archive/PROJECT_LEDGER_2026-11-29_amazon_audit_and_v033_status.md); see [technical risk assessment](docs/AMAZON_EXTENSION_RELIABILITY_AUDIT_2026-11-29.md).

**2026-11-29 — Orion v0.3.2 former status:** [Verbatim release record](docs/archive/PROJECT_LEDGER_2026-11-29_orion_v032_status.md).

Older November 27–28 current-state entries were moved **verbatim** to [their dated archive](docs/archive/PROJECT_LEDGER_2026-11-28_older_current_state_entries.md). The current release and future next steps remain above.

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

### 2026-11-29 — Account for verified external recurring bank transfers

Use canonical one-to-one bank-to-bill matches to distinguish a confirmed outside expense from a generic bank-classified transfer. Pending is provisional, posted is actual; do not duplicate the matching expectation. Same reporting evidence is used by Full and Lite, without modifying Plaid records or forecasts. This complements the already merged universal due-month safeguard in PR #916.

### 2026-11-29 — General Budget obligation completeness

When a known payment passes its due date, retain its monthly Budget amount under Expected until a displayed forecast or verified counted bank charge takes over. Apply to all saved expense schedules and one-offs, not a mortgage-only merchant name; never treat a generic transfer as proven paid. Keep one economic expense per occurrence, preserve pending uncertainty, and use the same calculation in Full and Lite. No bank-source or checking-balance changes.

### 2026-11-29 — Shared editable pink and green, brighter neon pink

One canonical `brand-palette.css` controls the brightened saturated pink and original mint green for all active interfaces, Budget bars, badges and branding. Derived darker text colors keep contrast; financial-danger red and neutral/blue navigation retain their separate meanings. Static home-screen PNGs are generated repeatably from the same CSS values; the bank server serves them dynamically from source, preserving signed-out Lite access and icon identity. See [brand-color maintenance](docs/BRAND_PALETTE.md). Core and desktop/iPhone browser checks required before merge.

### 2026-11-29 — Use house with Budget-green dollar sign everywhere

The approved glossy pink house replaces the earlier pink bank as Full and Lite's shared branding. The green dollar mark matches the Budget under-target bar (#8BDCAB). Cache-bust PNG icon and manifest URLs for Home Screen installs, add same artwork to auxiliary owner pages, and preserve separate Lite identity and sharing boundaries. No banking or spending logic changes; release status is tracked in Current state.

### 2026-11-29 — Pink bank logo for Full and Lite Home Screen installs

One emoji-style pink bank logo replaces the old title marker and browser icon. Lite shares icon artwork but has separate iOS app title/manifest and must retain link-specific access after installation. Public access is constrained to static logo bytes/manifest, never private bank data or account actions. Test mobile/desktop before merge.

### 2026-11-29 — Show purchase refunds throughout Ledger and Lite

A uniquely matched posted credit marks the original posted transaction **Refunded** or **Partially refunded** (credited amount); the credit remains a separate **Refund credit**. Display in Activity, full Budget detail, Lite review and Lite Budget. Repeated ambiguous merchants and pending credits do not mark a purchase as refunded. Fictional core and desktop/iPhone tests passed; PR #905 merged and Render release verified live. Bank records and spending math unchanged.

### 2026-11-29 — Keep full merchant name beside Lite Budget note

Fix the Budget-row CSS flex priority so short names like Amazon remain completely legible alongside a long saved note on mobile; only the optional note should ellipsize. Geometry assertions passed on desktop Chromium/iPhone WebKit along with bank/forecast CI. Bank merchant values, notes and backend remain unchanged; merged and independently verified live in PR #903.

### 2026-11-29 — Simplify Amazon note text in Lite

Display product names without the redundant “Possible Amazon:” prefix across Lite transaction note clues and Budget previews/editors, while retaining the actual product detail and canonical source Note for matching/reconciliation. Do not rewrite unchanged Notes on a category-only edit. No change to permissions, bank facts, Amazon sync confidence or forecast calculations. Desktop Chromium/iPhone WebKit and banking/forecast tests passed; merged and verified live in PR #901.

### 2026-11-29 — Lite notes in Budget rows and stable Skip placement

Display available saved purchase Notes on the same line as the Budget merchant, muted and ellipsized while keeping amount and mobile layout readable; no new shared data or bank writes. Remove one overly cautious Amazon warning line, retaining actual product evidence for categorization. Keep the Skip for now and Refresh controls anchored at the same viewport positions with safe-area handling and scroll clearance, even as detail heights vary. Desktop Chromium/iPhone WebKit and bank/forecast safety suites passed; merged and verified live via PR #899.

### 2026-11-29 — Lite budget row-tap editing and emoji placement

Move over-budget 💥 to the left of category dollars. Remove small per-transaction Edit buttons; instead, make each visible posted/pending purchase a single full-width, minimum-48-pixel tappable and keyboard-accessible row with an understated chevron, expanding the existing category and personal Note editor in place. A second tap closes it, Cancel collapses it, and switching rows closes the previous one; never auto-open the iOS category selector. Expected future purchases remain view-only; bank amounts, accounting, security and API are unchanged. Desktop Chromium and iPhone WebKit plus banking/forecast CI passed; merged and verified live in PR #897. No further action required.

### 2026-11-29 — Lite over-budget clarity and pending purchase editing

Requested stronger pink warning and a 💥 beside over-budget dollars. Enable the existing simple category/Note editor on pending as well as posted Budget purchases, reusing authoritative preference overrides and Plaid's linked pending-to-posted identity migration; do not edit bank facts or expose forecast management through the shared link. Keep expected future expense lines clearly labeled and not editable. Maintain expanded category groups after a save so the spouse can continue without reopening sections. PR #895 merged and verified live; both required CI suites passed. Browser fixtures reconciled to category budget totals.

### 2026-11-29 — Ledger Lite Budget progress bar colors

Owner requested a soft bright pink over-budget bar and matching pastel green under-budget bar in Lite’s final Budget view. Updated only the Lite meter color CSS variables (under #8bdcab, over #f58cbd), leaving full Ledger, labels, math, API and bank data unchanged. Added fictional Chromium/WebKit visual-computed-style checks for both states, including moving a category into over-budget status. Merged and deployed via PR #893; required banking/forecast and Chromium/WebKit tests passed. The public web fetch could not independently access `/healthz`; Render confirms the exact merged SHA live.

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
