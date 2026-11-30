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

