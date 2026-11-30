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
