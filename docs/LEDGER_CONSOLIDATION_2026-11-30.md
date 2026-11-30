# Ledger Full/Lite consolidation — November 30, 2026

This document records the public-code, source-level consolidation in PR #948. All examples and tests use fictional records. The production banking state and private credentials are not in the repository.

## Scope and boundaries

1. **Shared Budget read model.** `ledger-presentation.js` provides one set of category ordering, budget targets, pending-inclusive totals, overage/progress calculations, Amazon item allocation, refund reversal partitioning, and display names. The Full Budget and Lite Budget both call these helpers. All partitions conserve integer cents; incomplete item evidence is a fallback to the bank amount, not a second transaction.
2. **Consistent transaction presentation.** A shared display contract handles original merchant, shortened Note preview (without the redundant “Possible Amazon:” prefix), posted/pending/expected source descriptions, private account nicknames, and safe HTML escaping. Full and Lite use common visual tokens for interactive rows while retaining separate controls: Full is an advanced editor; Lite's bearer link is scoped to the existing review/category/Note functions.
3. **Financial consistency.** Existing `accounting.js`, `planner-transactions.js`, and the canonical forecast stay authoritative. Pending bank activity counts immediately for Budget, and coverage recognizes bank-observed pending expense/income where appropriate. Pending provenance and confirmed prediction replacement remain available for reconciliation; card purchases never become checking-account debits until settlement. Shared normalization of Lite's review and Budget avoids divergent handling of refunds and pending dates.
4. **Styles and Amazon navigation.** Theme color roots and transaction focus/hover colors are shared. The final Full Budget layout rules are extracted from the large `planner.css` file into `ledger-budget.css`, inserted at the original cascade position before `ledger-interface.css`. Existing Full Budget layout geometry is preserved. The verified desktop Chrome extension is presented before paused Orion guidance; older TinyFish guidance remains a legacy disclosure, without triggering a paid check.
5. **Modularization and retirement.** One presentation helper and one household preparation module replace repeated code in giant front-end/server files. Full Budget reporting computes the accounting measures once per bank record. The `modern.css` file was not linked from active pages and is retired from source/static server allowlists, with a 404 regression test. Historical forecast implementations are **retained** because existing compatibility and regression tests still use them.

## Safety rules retained

- No edits to Plaid bank facts, linked account control, authentication, encrypted storage, existing Render infrastructure, private bank connections or persisted household data.
- One authoritative forward forecast and conservation of card-payment/transfer/refund identities.
- Existing Full/Lite share-boundary validation and revision checks remain on private server endpoints; no Full account balances become available via a Lite link.
- UI changes are display-only; selectors and filters must not trigger the three-year forecast or rebuild unrelated prepared pages.

## Verification

The mandatory `tests/ci-suite.cjs core` suite and the existing desktop Chromium and iPhone WebKit browser suite must pass on **the exact final feature head** before merge. This includes new `tests/ledger-presentation-smoke.cjs` cases for escaping, nicknames, pending-inclusive Budget totals, Amazon split conservation and refunds; updated private server and browser regressions; and navigation/performance guards. A passing branch check is not evidence of private Render deployment. Confirm the merged main commit, GitHub Pages status, and Render `/healthz` commit independently before reporting live.

## Deliberately not removed

The legacy forecasting and recurrence files listed in `PHASE5_LEGACY_RETIREMENT.md` are still exercised by tests. The existing paid Amazon backend remains for backward compatibility but is paused/secondary in the owner interface. Any removal of these paths should be a separate compatibility-backed change, not an unsupported deletion during an otherwise financial-safe consolidation.
