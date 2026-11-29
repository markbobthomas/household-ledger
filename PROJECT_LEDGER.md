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
- **Current Lite:** One-at-a-time uncategorized review plus the existing expandable monthly Budget. Posted and pending Budget purchases open an inline category/Note editor by tapping their full transaction row (no separate Edit button); expected forecast entries remain read-only. Plaid's verified pending-to-posted link migrates those edits to the posted charge; unmatched replacements must not be guessed. Full and Lite switch at the top; the signed-in owner can open Lite without a sharing token, and sharing/revocation controls remain in Lite. Advanced bill scheduling, checking-balance planning, AI analysis, settings and diagnostics stay in full Ledger. Both use the same private authoritative accounting, revisions and conflict checks.
- **Lite review contract (PR #790):** Skip is only movement to the next purchase, not a stored decision or a separate skipped state. Refresh always restarts the current uncategorized queue, including purchases passed over; categorization and note saves persist. At the end of a pass use the same Refresh action; do not add a separate skipped-item review flow.
- **Lite header (PR #792):** The top bar has only the Ledger Lite name and a direct Full Ledger link. The one-line review heading shows the uncategorized count, with no repetitive introduction. The signed-in owner can manage sharing from a small link below the content; this link is not exposed to shared-link recipients.
- Further increasing scope, especially financial balances, older-month history or account activity beyond the currently shared Budget, requires an explicit privacy/access design. PR #786 first allowed correcting posted purchases; PR #895 explicitly adds pending-purchase category/Note corrections only, without granting access to bank account controls or forecast management. Do not extend this scope implicitly. Never duplicate transaction or budget logic. Both interfaces should remain coherent on desktop and mobile; "Lite" is a UX choice, not a separate physical app.

## Deployment, privacy and safety

- **Public GitHub repo.** Use only fictional test records and aggregate descriptions. Do **not** put private banking values, transaction identifiers, passwords, secrets, category-sharing tokens or real financial exports in this file or public tests.
- Existing private Render/Plaid server uses encrypted state, separate forecasts and encrypted analysis/session files. Never change live disk paths, persistent storage, encryption key, institution connections, authentication, infrastructure or production bank state without specific approval and verified preconditions.
- A **merged PR**, public GitHub Pages publish, passing checks and **private Render live deploy** are four distinct facts. Verify existing private service deploy and read-only `/healthz` full SHA independently; do not infer live deployment from merge or a demo publish. See [DEPLOYMENT_STATUS.md](DEPLOYMENT_STATUS.md).
- Use a focused branch and checked PR. For banking/server code, run mandatory core banking/forecast CI; add Chromium/iPhone WebKit checks for changed UI/interaction. Merge only on passing relevant checks. Update this compact file with actual results.
- After each Ledger task update **Current state / Next action** and append one concise dated entry under **Recent decisions and releases**. Archive older entries when the active document approaches ~40 KB, retaining a stable link and chronological history. Avoid rewriting an ever-growing full historical snapshot for each prompt.

## Current state / Next action

**2026-11-29 — Ledger Lite row-to-edit refinement (verification pending):** Moved 💥 before over-budget category dollars. Replaced separate Budget Edit buttons with full-row touch/keyboard actions for posted and pending bank purchases, expanding existing category/Note controls directly below the row. Tapping again, Cancel, or another row closes the editor; only one is open at a time. Expected planned entries stay read-only, and category/bank safeguards remain unchanged. Dedicated desktop Chromium/iPhone WebKit checks added. Awaiting PR CI, merge, and private Render SHA verification.

**2026-11-29 — Ledger Lite pending-editor and pink warning VERIFIED LIVE:** [PR #895](https://github.com/markbobthomas/household-ledger/pull/895) merged at `db6be2ed92dc7fb21b8b61fdba9e1acd34454613`. The exact tested PR head `baed804ab0250e622379e0cf4f64dd4520a9341d` passed [banking/forecast CI #46309084810](https://github.com/markbobthomas/household-ledger/actions/runs/46309084810) and [desktop Chromium/iPhone WebKit CI #46309084809](https://github.com/markbobthomas/household-ledger/actions/runs/46309084809). Private Render deployment `dep-dc692vi9lscs7387os00` independently confirmed **live** for the exact merge SHA at 2026-11-29 20:57:03 UTC. Lite now uses saturated `#f02e8c` over-target bars and a 💥 beside over-budget amounts. Posted and pending bank purchases permit scoped category/Note edits, including note-only uncategorized edits; expected forecast entries stay read-only. Open Budget groups persist through save. Actual bank amounts, linked accounts and full Ledger calculation logic unchanged; pending-to-posted preference transfer uses only explicit provider-linked IDs.

**2026-11-29 — Ledger Lite budget palette VERIFIED LIVE:** [PR #893](https://github.com/markbobthomas/household-ledger/pull/893) merged at `4551abc67ae2852bc3e463f1113b2fa3a6ea0cfa`; banking/forecast CI [#46306126158](https://github.com/markbobthomas/household-ledger/actions/runs/46306126158) and desktop Chromium/iPhone WebKit CI [#46306126207](https://github.com/markbobthomas/household-ledger/actions/runs/46306126207) both passed on tested head `5c311ad2f51b50d2bd033c6dbd77598030eddd42`. Private Render deployment `dep-dc68k7g473hc73bgbtl0` independently confirmed **live** for merge SHA at 20:25:40 UTC. Under-budget progress meters are pastel green `#8bdcab`, over-target meters pastel pink `#f58cbd`; no budget arithmetic, account authority or full Ledger styling changed. Public `/healthz` HTTP confirmation was unavailable via web; Render status and SHA are verified.

**2026-11-29 — Desktop Chrome Amazon reliability v0.3.8 VERIFIED LIVE:** [PR #891](https://github.com/markbobthomas/household-ledger/pull/891) merged to main as `2b55e971854d1354ea4628712dc0598af7008828`, exact tested PR head `8736698a73f1359e05ff88bbabe50ea54f9f5627`. Required [banking/forecast CI #46304326945](https://github.com/markbobthomas/household-ledger/actions/runs/46304326945) and [desktop Chromium/iPhone WebKit CI #46304326925](https://github.com/markbobthomas/household-ledger/actions/runs/46304326925) both **passed**. Private Render deploy `dep-dc68bbjrjlhs739ofcs0` independently confirmed **live** at `2026-11-29T20:06:47Z`. Owner confirms the earlier v0.3.7 signed-in Chrome Amazon sync works. v0.3.8 fixes the tab-load observer race and caps per-order page waits at 11 seconds; notes/payment matching, bank facts, categories, safety, and automatic schedule are unchanged. Updated Chrome-first popup/help/installer to reflect verified desktop use and mark Orion/iPhone paused; old code remains. **No immediate action required while installed Chrome v0.3.7 works**; replacing/reloading unpacked Chrome v0.3.8 later is optional for these hardening fixes. No real private bank data in repo, no paid scans or secrets changed.

**2026-11-29 — Chrome Amazon sync accepted by owner; v0.3.8 maintenance hardening:** Owner confirmed the v0.3.7 Chrome Amazon scan now works. Keep the payment-first matching, pending eligibility, manually written Notes, unique real-payment/amount/date checks, refund exclusion, ambiguous-order abstention, 30-order detail limit, bank read-only status and optional desktop auto checks unchanged. Code hardening: subscribe to tab-load events *before* checking completion to avoid a missing event and 30-second false stall; cap each order-detail page load at 11 seconds and leave unreadable order evidence empty/uncertain rather than guess. Added synthetic fast-event/timeout/listener-cleanup checks, updated v0.3.8 installer and desktop-first guidance, marked old iPhone guide paused and corrected outdated 'never signed-in tested' claims. CI/merge/Render pending; already-working v0.3.7 needs no immediate action; v0.3.8 local unpacked reload optional for hardening.

**2026-11-29 — Chrome Amazon full visible-charge scan v0.3.7 VERIFIED LIVE:** [PR #889](https://github.com/markbobthomas/household-ledger/pull/889) merged code `db5045ba22122d12daf54de977738add046372ca`; exact PR head `ff8375d1309f3c789c7fece40bd1069397cb80e2` passed [core banking/forecast CI #46303074721](https://github.com/markbobthomas/household-ledger/actions/runs/46303074721) and [Chromium/iPhone WebKit UI CI #46303074715](https://github.com/markbobthomas/household-ledger/actions/runs/46303074715). Private Render `dep-dc6857lbedkc73ffoi8g` confirmed **live** at `2026-11-29T19:53:29Z`. Root cause was a completed scan showing 8 rows while 31 charged records were visible on a different Amazon tab; the user report also used outdated local extension status wording. Chrome v0.3.7 parses and reconciles date-bulleted visible charges, selects richest open Amazon Payments tab read-only, tries bounded scroll on a temporary tab, reports total visible and safely ambiguous multi-order charges, rejects unreadable lines, and never modifies bank records. **Next:** owner replaces/reloads the unpacked Chrome extension, verifies popup displays v0.3.7, keeps the fuller signed-in Amazon Payments tab open, runs Sync now, and checks the older blank Note and any private unmatched reason. The specific Note is **not confirmed saved** without that run.

**2026-11-29 — Desktop Chrome Amazon incomplete payment coverage v0.3.7:** Owner reported a Completed extension run showing only 8 payments/0 Notes and the previous v0.3.5 wording, despite v0.3.6 being live. Read-only connected Amazon Transactions page showed 31 explicit charged entries (and eight refunds), including the older charge sought by the owner. Existing scraper only queries certain DOM wrappers, sorts by short text and stops as soon as any payment appears, so it can omit older transactions while claiming success. v0.3.7 adds an independent strict date-bulleted charge parser, merges with DOM findings, never imports refunds, safely excludes and counts multi-order payment blocks without blocking other charges, waits for stable coverage, and shows visible and ambiguous counts. It chooses the richest already-open Amazon Payments tab read-only or performs bounded scrolling of a temporary tab. The owner's Chrome popup still needs local unpacked-folder replacement/reload; duplicate/old extensions should be removed. Code/CI/Render verification pending. Do not claim the specific bank Note was saved without a subsequent observed signed-in scan.

**2026-11-29 — Chrome Amazon evidence recovery v0.3.6 VERIFIED LIVE:** [PR #887](https://github.com/markbobthomas/household-ledger/pull/887) merged at `4651a3cfc909f4341a5d42812cf9407fb20f7dd1` after banking/forecast CI [#46301065815](https://github.com/markbobthomas/household-ledger/actions/runs/46301065815) and Chromium/iPhone WebKit UI CI [#46301065856](https://github.com/markbobthomas/household-ledger/actions/runs/46301065856) passed on exact PR head `997f743c7878a832df90bd74722d5c93ca462429`. Private Render deployment `dep-dc67qu0ae00c73fhl3sg` reports **live** at `2026-11-29T19:32:08Z`. Desktop Chrome extension v0.3.6 now recovers cleared Notes from intact account/amount-validated Amazon evidence on Sync now and returns private unresolved charge reasons; missing product titles never authorize guessed items. No bank facts, manual Notes or categories rewritten. **Next:** owner must replace/reload unpacked Chrome ZIP, Sync now, then check the Note and any exact unmatched-charge reason. Live Amazon acceptance still pending owner observation.

**2026-11-29 — Desktop Amazon cleared-Note recovery and specific unmatched reasons:** Read-only inspection showed an empty personal Note while Lite still flagged previously saved Possible Amazon evidence. The current extension drops payment rows if linked order product extraction fails and hides the reason. v0.3.6 will retain incomplete payment rows for *diagnostics only* and restore cleared Notes from valid existing bank-account/amount-matched evidence on an owner-triggered browser scan, preserving original Possible wording. Private Chrome last-run status reports per-unmatched-charge date/amount/reason. No invented items, category changes, Plaid edits or overwritten personal Notes. Real order-detail DOM remains unverified; source/CI/merge/Render pending.

**2026-11-29 — Amazon browser pending Notes and diagnostics VERIFIED LIVE:** [PR #885](https://github.com/markbobthomas/household-ledger/pull/885) merged code `8a464f3408d13a84d59c93e04079ce15cf14f511`. Exact head `5835e3ca0f5fdfdf413d83a0195d9991a9c49a12` passed core banking/forecast [#46297641981](https://github.com/markbobthomas/household-ledger/actions/runs/46297641981) and Chromium/iPhone WebKit UI [#46297642031](https://github.com/markbobthomas/household-ledger/actions/runs/46297642031). Private Render deployment `dep-dc67a0jrjlhs739n30rg` was **live** at `2026-11-29T18:55:31Z`. Desktop extension v0.3.5 is available through Ledger's new ZIP but the owner's installed unpacked Chrome extension still requires local reload/reinstall. Pending Notes are provisional; no user Notes, Plaid source, bank amounts or forecasts changed by the release. Owner's original unannotated charge with an existing personal Note will become eligible for a new Possible product Note if that Note is deleted; match requires uniqueness, readable order details and inclusion in scan coverage. Live acceptance still pending owner rerun.

**2026-11-29 — Desktop Amazon browser pending Note eligibility + scan coverage:** User requests including pending Amazon bank charges, and an explanation for a missing Note on an older order. Existing bank-only eligibility skipped pending. Desktop payment-first matching now includes pending as provisional Possible Notes (no auto category/Plaid mutation); browser status reports pending eligible/matched/newly noted/unresolved, posted unresolved, unreadable product links and 30-order scan limit. Payment list sorted newest-first before cap. Same order can have multiple charges and refunds; original missing-Note cause not provable from prior aggregate extension status. v0.3.5 source in branch; final CI/merge/Render/user reinstall pending. Existing personal Notes are preserved and counted; deleting one makes that charge eligible on next scan, but a unique readable Amazon match is still required. Pending authorization Notes never trigger automatic categories.

**2026-11-29 — Owner direction: desktop Amazon scans only:** All active Amazon extension scans will be performed in desktop Chrome/Edge. Pause iPhone/Orion integration work for now; existing code and older setup documentation may remain in the repository, but they are not the active validation target. Next step: install/reload Chrome v0.3.4 and verify a signed-in payment scan and saved Notes; current code/CI/Render success does not establish that live Amazon acceptance.

**2026-11-29 — Chrome v0.3.4 RELEASE VERIFIED:** [PR #882](https://github.com/markbobthomas/household-ledger/pull/882) merged at `7da6dc3f70ab7352cac6f2eb07442a9b6b301b55`. Core banking/forecast CI [#46293090098](https://github.com/markbobthomas/household-ledger/actions/runs/46293090098) and desktop Chromium/iPhone WebKit CI [#46293090072](https://github.com/markbobthomas/household-ledger/actions/runs/46293090072) passed on exact head `cd0b4729cb2627568daa11219f1ae1885840bdeb`. Render deployment `dep-dc66jjutlv9c73a2irc0` reports **live** for exact merged SHA at `2026-11-29T18:07:45Z`. No banking data/Plaid/forecast mutation. Owner must replace/reload unpacked Chrome extension, verify popup v0.3.4 and try Sync now. Live signed-in Amazon parsing/Notes remain unverified.

**2026-11-29 — Desktop Chrome v0.3.4 routing fix:** Owner clarified prior `Amazon Payments opened` status came from desktop Chrome, not Orion. Popup incorrectly sent all manual clicks into phone foreground mode. v0.3.4 routes desktop to the existing full one-click payment/order/Notes workflow with auto OFF, preserves Orion foreground behavior, and updates ZIP steps/tests. User must reload/reinstall Chrome's unpacked extension; real Amazon account acceptance remains unverified.

**2026-11-29 — Orion first-tap field observation:** Extension reported `Action needed` immediately after opening Amazon Payments; scan explicitly did not start and no Notes were changed. Source and fictional foreground test confirm this is intentional two-tap behavior when the visible tab is not yet Payments; it is **not** a scan failure or successful sync. Next: owner loads the Transactions list, reopens extension from that tab, taps Sync now, and reports the resulting stage/counts. Real account acceptance remains unverified. No code change.

**2026-11-29 — Orion/Chrome extension setup VERIFIED LIVE:** [PR #879](https://github.com/markbobthomas/household-ledger/pull/879) merged at `057f8cc7f8ef77df4668cf41ec10a8d8fc20d4f8` (exact tested head `4869067953c5ee5acd6ee6e966d4a79ea1d77d7c`). Core banking/forecast CI [#46278320978](https://github.com/markbobthomas/household-ledger/actions/runs/46278320978) and desktop Chromium/iPhone WebKit CI [#46278320913](https://github.com/markbobthomas/household-ledger/actions/runs/46278320913) passed. Ledger → Amazon purchases now has independent expandable Orion iPhone and desktop Chrome/Edge steps with two authenticated ZIP downloads, `/amazon-extension/orion.zip` and `/amazon-extension/chrome.zip`. Both archives contain current source and browser-specific install instructions; ZIP CRC/source parity, auth-gated downloads and no bank mutation tested. Existing private Render deployment `057f8cc` is **live** (`2026-11-29T15:28:48Z`). No extension logic, bank state, Plaid, or service settings changed. Real signed-in Amazon-to-Ledger sync remains unverified, especially on Orion; use ZIP/CSV manual importer as fallback.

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

### 2026-11-29 — Lite budget row-tap editing and emoji placement

Move over-budget 💥 to the left of category dollars. Remove small per-transaction Edit buttons; instead, make each visible posted/pending purchase a single full-width, minimum-48-pixel tappable and keyboard-accessible row with an understated chevron, expanding the existing category and personal Note editor in place. A second tap closes it, Cancel collapses it, and switching rows closes the previous one; never auto-open the iOS category selector. Expected future purchases remain view-only; bank amounts, accounting, security and API are unchanged. Browser tests cover phone/desktop row behavior and emoji placement; verify CI and deployment before calling live.

### 2026-11-29 — Lite over-budget clarity and pending purchase editing

Requested stronger pink warning and a 💥 beside over-budget dollars. Enable the existing simple category/Note editor on pending as well as posted Budget purchases, reusing authoritative preference overrides and Plaid's linked pending-to-posted identity migration; do not edit bank facts or expose forecast management through the shared link. Keep expected future expense lines clearly labeled and not editable. Maintain expanded category groups after a save so the spouse can continue without reopening sections. PR #895 merged and verified live; both required CI suites passed. Browser fixtures reconciled to category budget totals.

### 2026-11-29 — Ledger Lite Budget progress bar colors

Owner requested a soft bright pink over-budget bar and matching pastel green under-budget bar in Lite’s final Budget view. Updated only the Lite meter color CSS variables (under #8bdcab, over #f58cbd), leaving full Ledger, labels, math, API and bank data unchanged. Added fictional Chromium/WebKit visual-computed-style checks for both states, including moving a category into over-budget status. Merged and deployed via PR #893; required banking/forecast and Chromium/WebKit tests passed. The public web fetch could not independently access `/healthz`; Render confirms the exact merged SHA live.

### 2026-11-29 — Verified Chrome extension hardening release

[PR #891](https://github.com/markbobthomas/household-ledger/pull/891) merged at `2b55e971`, exact head `8736698a` passed core CI #46304326945 and browser UI CI #46304326925, Render confirmed live at 20:06:47 UTC. Desktop Chrome v0.3.8 fixes a page-load event race and bounds each order-detail load without changing conservative bank matching or saved Notes; help/ZIP now prioritize desktop and reflect owner acceptance. Owner can continue using successful installed v0.3.7; update unpacked extension if wanted. iPhone work remains paused.

### 2026-11-29 — Preserve working desktop Amazon sync while hardening lifecycle

Owner reported successful real desktop Chrome scan. Avoid broad rearchitecture: leave matching, payments, Notes, bank authority and automation schedule as shipped. Fix only a missed `tabs.onUpdated` load race, bound per-order load time, add regression tests, and reconcile setup/help language to the verified desktop state. Keep iPhone work paused; avoid any private bank fixtures or new external services. PR/test/release statuses to record after verification.

### 2026-11-29 — Chrome payment coverage release verified live

Merged [PR #889](https://github.com/markbobthomas/household-ledger/pull/889) as `db5045ba`; exact tested head `ff8375d` passed core #46303074721 and desktop Chromium/iPhone WebKit UI #46303074715. Render confirmed live at 19:53:29 UTC. Release Chrome v0.3.7 with strict visible dated charge reconciliation, guarded multi-order ambiguity, richest existing tab choice and optional bounded scroll on temporary tab. Actual local Chrome v0.3.7 reinstallation and restored product Note still require owner observation. No Plaid changes or automatic category/amount guesses.

### 2026-11-29 — Amazon scan coverage and outdated local extension

User-supplied scan read 8 payments, 8 orders, 0 Notes saved, 1 unmatched posted charge; its status label matches older code rather than shipped v0.3.6. The current Amazon browser tab lists 31 charges, so eight reads demonstrate incomplete coverage. Fixed scraper to parse strict visible dated/charged/amount/order blocks as independent evidence, protect refund exclusion, reject ambiguous blocks, await stable list and surface visible charge count. Desktop-only implementation; no bank-data edits or guessed product identities. Version v0.3.7 requires a manual local Chrome extension replacement; Render deploy alone is not an extension update.

### 2026-11-29 — Live verified desktop Amazon Note recovery

Merged PR #887 (`4651a3cf`) passed core #46301065815 and browser #46301065856; Render confirmed live for exact code SHA at 19:32:08 UTC. New Chrome ZIP v0.3.6 still needs local reload. A cleared Note may be restored from existing valid Possible Amazon evidence even when new order details are unreadable; if not, the extension reports a private charge-specific reason. No paid TinyFish run, Plaid mutation, or mobile integration work. Older state records were archived verbatim before compacting.

### 2026-11-29 — Restore valid prior Amazon evidence after cleared personal Note

Source confirms the browser scan formerly discarded any payment whose linked order did not return product names, preventing diagnosis and reuse of valid previously saved evidence. Restore blank Notes only from structured Amazon records still matching the bank account and amount; keep saved uncertainty and protect every nonblank personal Note. Show private charge-specific unmatched reasons rather than aggregate totals alone. Desktop Chrome remains the active workflow. Release to verify.

### 2026-11-29 — Clearing personal Notes allows a new browser match

Owner asked whether deleting an existing personal Note permits Amazon scan to fill it. Confirmed: browser manual candidates exclude existing manually edited Notes; clearing the Note makes it eligible for the next scan, but only a uniquely supported payment/order match creates a provisional product Note. Expose the aggregate protected-personal-Notes count so blank vs preserved vs unmatched can be distinguished. Existing Notes are never overwritten.

### 2026-11-29 — Pending Amazon Notes, explicit unresolved counts

Pending bank authorizations are eligible for unique date/amount/product matches and only provisional Notes; preserve owner edits, bank records, pricing and categories. Surface pending and posted unresolved matches rather than treat every completed scan as complete coverage. Investigated an order with multiple charge/refund events; do not guess item provenance. Desktop Chrome-only priority remains. CI and release to verify.

### 2026-11-29 — Desktop-only workflow preference

Owner directs future Amazon browser scanning and reliability work to desktop Chrome/Edge only; do not pursue mobile Orion integration for now. No code changes to an existing historical Orion implementation are required for this preference. Desktop v0.3.4 release and current unverified live Amazon acceptance are documented above.

### 2026-11-29 — Chrome one-click fix merged, safety checked, Render live

PR #882 merged code SHA `7da6dc3f`; core CI #46293090098 and Chromium/WebKit CI #46293090072 passed on head `cd0b4729`; existing private Render deploy is live at merge SHA. No new paid browser run or private bank data changed. Extension ZIP must be reinstalled/reloaded on desktop before owner-side acceptance; genuine Amazon charge-to-Note result pending.

### 2026-11-29 — Chrome manual sync routing correction

Corrects prior Orion attribution: desktop Chrome v0.3.3 used two-tap foreground mode. Explicit popup-selected desktop mode triggers full payment/order/Notes scan with auto OFF; fictional tests cover both modes. No bank/Plaid changes.

### 2026-11-29 — Orion first-tap status investigated (no code change)

Observed first-run `Action needed: Amazon Payments opened` matches current v0.3.3 `automaticSync(...,{mobile:true})` handoff and its fictional `amazon-orion-foreground-smoke` test. The scan never started, so no Notes could have been saved. Owner's next step is second tap from a loaded, signed-in Transactions tab with a signed-in Ledger tab also open. Real-device acceptance still pending; do not infer success. Documentation-only record.

**2026-11-29 — Browser extension ZIP release:** PR #879 merged; safety, real ZIP integrity and private-download tests, plus desktop Chromium/iPhone WebKit interactions passed. Render live commit `057f8cc` verified. Two user-expandable guides, two small ZIPs, one shared extension codebase; no bank changes. Real Amazon extraction still needs signed-in acceptance.

**2026-11-29 — Cross-platform Amazon audit:** Research only. Did not change extension source. Conclusion: Orion iOS support and current Amazon page extraction remain unverified; preserve safe ZIP/CSV route, require capability+parser tests on real authenticated pages before claiming production reliability. [Audit](docs/AMAZON_EXTENSION_RELIABILITY_AUDIT_2026-11-29.md).

**2026-11-29 — v0.3.3 release verified:** [PR #876](https://github.com/markbobthomas/household-ledger/pull/876) merged; both required suites passed and private Render reported same commit live. This fixes the wrong manual route from desktop-like Orion UA, not yet actual Amazon parsing; owner's updated extension test must confirm a completed scan and saved-Notes count.

**2026-11-29 — Mobile/manual sync repeatedly stalling:** Owner installed v0.3.2 but observed desktop background stage (“Opening Amazon Payments”) on iPhone; v0.3.3 removes UA-based routing for all manual Sync now operations, exercises desktop-spoofed Orion fixture and flags stalled progress. CI and real device verification are separate gates.

**Archived 2026-11-26 entries:** [Chronological release notes](docs/archive/PROJECT_LEDGER_updates_2026-11-26.md). All original entries are preserved in that archive; the latest decisions remain below.

**Earlier releases (Nov 27):** [Mortgage/payment reconciliation and card-calendar releases archived verbatim](docs/archive/PROJECT_LEDGER_2026-11-27_early_releases.md). Subsequent decisions follow.

**Earlier 2026-11-27 decisions:** [Initial Amazon/AI design and categorization agreements, archived verbatim](docs/archive/PROJECT_LEDGER_2026-11-27_initial_ai_and_amazon_decisions.md).

**Earlier 2026-11-27 category / Amazon cloud research:** [archived verbatim](docs/archive/PROJECT_LEDGER_2026-11-27_early_amazon_notes.md).

**Earlier 2026-11-27 TinyFish initial setup and release notes:** [archived verbatim](docs/archive/PROJECT_LEDGER_2026-11-27_tinyfish_early_setup.md).

Earlier 2026-11-27 TinyFish setup, API and cost-policy decisions are preserved **verbatim** in [the early November 27 release archive](docs/archive/PROJECT_LEDGER_recent_2026-11-27_early.md). More recent entries remain below.

Archived 2026-11-27 decisions: [November 27 recent-decision archive](docs/archive/PROJECT_LEDGER_recent_2026-11-27.md). Every dated entry was preserved before being condensed here.

Older 2026-11-28 Amazon/TinyFish records and mobile experiment history are preserved verbatim in [the historical archive](docs/archive/PROJECT_LEDGER_2026-11-28_payment_first_tail.md).
