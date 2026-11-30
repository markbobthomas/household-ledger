# Archived November 29 desktop Amazon integration release notes

### 2026-11-29 — Verified Chrome extension hardening release

[PR #891](https://github.com/markbobthomas/household-ledger/pull/891) merged at `2b55e971`, exact head `8736698a` passed core CI #46304326945 and browser UI CI #46304326925, Render confirmed live at 20:06:47 UTC. Desktop Chrome v0.3.8 fixes a page-load event race and bounds each order-detail load without changing conservative bank matching or saved Notes; help/ZIP now prioritize desktop and reflect owner acceptance. Owner can continue using successful installed v0.3.7; update unpacked extension if wanted. iPhone work remains paused.

### 2026-11-29 — Preserve working desktop Amazon sync while hardening lifecycle

Owner reported successful real desktop Chrome scan. Avoid broad rearchitecture: leave matching, payments, Notes, bank authority and automation schedule as shipped. Fix only a missed `tabs.onUpdated` load race, bound per-order load time, add regression tests, and reconcile setup/help language to the verified desktop state. Keep iPhone work paused; avoid any private bank fixtures or new external services. PR/test/release statuses to record after verification.

### 2026-11-29 — Chrome payment coverage release verified live

Merged [PR #889](https://github.com/markbobthomas/household-ledger/pull/889) as `db5045ba`; exact tested head `ff8375d` passed core #46303074721 and desktop Chromium/iPhone WebKit UI #46303074715. Render confirmed live at 19:53:29 UTC. Release Chrome v0.3.7 with strict visible dated charge reconciliation, guarded multi-order ambiguity, richest existing tab choice and optional bounded scroll on temporary tab. Actual local Chrome v0.3.7 reinstallation and restored product Note still require owner observation. No Plaid changes or automatic category/amount guesses.

### 2026-11-29 — Amazon scan coverage and outdated local extension

User-supplied scan read 8 payments, 8 orders, 0 Notes saved, 1 unmatched posted charge; its status label matches older code rather than shipped v0.3.6. The current Amazon browser tab lists 31 charges, so eight reads demonstrate incomplete coverage. Fixed scraper to parse strict visible dated/charged/amount/order blocks as independent evidence, protect refund exclusion, reject ambiguous blocks, await stable list and surface visible charge count. Desktop-only implementation; no bank-data edits or guessed product identities. Version v0.3.7 requires a manual local Chrome extension replacement; Render deploy alone is not an extension update.

