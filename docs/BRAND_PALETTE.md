# Household theme colors — Settings

Ledger Settings → Theme colors provides **12 pastel pinks**, **12 soft/dark forest greens**, and **12 future-accent choices**. The default is Blush (#e7afc0), Forest (#406e56) and Lavender (#b3a0cb).

- The one source of permitted names/hex codes is [`theme-colors.js`](../theme-colors.js). Values are checked against that allowlist when saving and normalized when displaying.
- Full Ledger stores a single `predictions.themeColors` object via the existing encrypted, revision-checked preference save. Demo mode stores only a fictional local preference. The server's existing private `brand-palette.css` response then supplies the saved root variables `--ledger-pink`, `--ledger-green`, `--ledger-accent` to **every page**, including Lite's shared link, without exposing financial information.
- Pink/green feed the existing Budget bars, buttons, status text and other brand accents through the same CSS variables. `--ledger-accent` is **reserved for future use**; do not use it for an active UI component without a separate design decision.
- The private server dynamically recolors its pink-house/green-dollar icons for Full/Lite and generates the Lite install manifest from the saved palette; color assets are delivered without long-lived caching. iOS/Android may independently cache an already-installed Home Screen icon until the OS refreshes it.
- `brand-palette.css` and committed PNG files remain the **static/offline fallback** for GitHub Pages or unavailable private settings. To change those static fallback values, edit the CSS and regenerate with `node scripts/brand-icons.cjs --write`; this does **not** override an owner's saved live selection.
- These theme preferences are excluded from both client and server future-forecast input signatures: choosing a swatch never changes source transactions, deposits, budget accounting or checking balance estimates.

Verification: `node tests/theme-colors-smoke.cjs`, `node tests/brand-palette-smoke.cjs`, `node tests/ci-suite.cjs core` and the desktop Chromium/iPhone WebKit browser suite.
