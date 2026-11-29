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

