# Ledger pink and green: one place to edit

**Edit only [`brand-palette.css`](../brand-palette.css)** to change the two brand colors:

- `--ledger-pink: #ff0a9f` — saturated, brighter neon hot pink
- `--ledger-green: #8bdcab` — mint green used for under-budget bars and the house dollar symbol

All active Ledger and Lite screens use those shared CSS variables. Dark readable text, faint surfaces and hover/feedback shades use `color-mix()` derived from these two colors; they are not separate brand colors. Blue navigation and red financial-danger/error alerts are intentionally separate semantic colors.

**App icons and installations:** The 180/192/512-pixel house icons are generated from these same two CSS values and immutable original house artwork in `assets/house-icon-original-*.png`. The private Ledger server recolors them dynamically when requested and derives Lite's manifest toolbar color from the same palette. No external image generation or hardcoded second palette is required.

For **committed static copies** (including GitHub Pages), run `node scripts/brand-icons.cjs --write` after changing either token. This is a repeatable generation step, not another color-edit location. The mandatory `brand-palette-smoke` test calls `verifyIcons()` and fails if static copies are stale.

The browser checks verify that Full and Lite use the same actual green under-budget and pink over-budget fills. Keep the existing Lite share-link restrictions, sign-in policies, and bank forecasting untouched when changing brand values.
