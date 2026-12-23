# DEX Web

Build: 0.9.3-preview4. GitHub Pages interface with optional encrypted summary reading.
The private daily workflow publishes only data/dex-snapshot.json (AES-256-GCM).
Never upload a decryption key, credentials, private source or plaintext financial data.

Link each browser/PWA once using the separate snapshot key. It is stored as a
non-exportable CryptoKey in IndexedDB alongside the latest encrypted summary.
Reopening requires no Google login. Offline reading retains the last publication
date. Browser storage removal requires pairing again. This is not a password lock:
anyone using the linked browser can read the summary, as can malicious same-origin code.

Google consent is requested only for optional salary/deduction/planning edits, or legacy
unpaired reading. Tokens remain in memory. Signing out of Google keeps device
reading; Forget device removes the local key and encrypted copy.
Edit requests wait for the daily writer or a manual private workflow run.
Public ciphertext may remain in Git history; key rotation cannot revoke old copies.

The copy icon beside Net worth copies only the selected wealth summary: balances,
positions, aggregate deductions and applicable estimates, with dates and restrictions.
It excludes card spending, transactions, account identifiers and custom account names.
Amounts must be visible first. Copying is local and never sends data to an AI service;
pasting elsewhere shares those financial amounts with the destination you choose.

Settings > Employment and benefits configures salary, monthly or twice-monthly
paydays, contribution percentages, optional employer name and ESPP purchase calendar.
Effective dates and historical rules are preserved. Future changes can be moved or
cancelled as a whole, including explicit CRC balance corrections. Disabling a benefit
stops new contributions without erasing balances. Partial months are not prorated.
Private workflow processing and Google edit consent are required to apply changes.

FIRE uses current selected net worth without assumed future contributions. House
cash/mortgage scenarios are illustrative, not financial advice. Restricted ROP
is shown separately, never automatically released at a given age.
FIRE assumptions are encrypted locally in dex-fire-v1, separately from pairing.
Settings > Another device supports manual and opt-in automatic backups of preferences
and FIRE. Automatic submission requires the linked app open, online and authorized
to edit. Wait for confirmation before switching. Link with the existing snapshot key to
restore the applied settings. No new service or authentication system is needed.
The local key shares browser storage: this protects neither against an unlocked
device nor malicious same-origin code. Unbacked changes are lost when storage clears.

Configure Pages from main/root. The private repository requires DEX_SNAPSHOT_KEY,
DEX_PUBLIC_DEPLOY_KEY (SSH deploy key, write access only to this repository), and
DEX_PUBLIC_SNAPSHOT=enabled. The deploy key has no scheduled expiration.
No personal access token, GitHub App or new backend service is required.

Institution marks belong to their respective owners; no affiliation is implied.
Official assets, retrieved 2026-09-23:
- BAC: https://www.baccredomatic.com/themes/custom/bac_theme/images/bac_logo.svg
- MultiMoney: https://nextgen-mmcr.cdn.prismic.io/nextgen-mmcr/1c7e2936-efe4-4074-904d-1dd46c451d08_LogoSmileMM.svg
- Interactive Brokers: https://www.interactivebrokers.com/images/web/favicons/home-screen-icon-192x192.png
- Binance: https://bin.bnbstatic.com/static/images/common/favicon.ico
The Binance symbol is rendered locally as SVG geometry instead of enlarging the favicon.
BAC product art retrieved 2026-10-15, with transparent outer margins trimmed:
- LifeMiles Visa Infinite (Black): https://www.baccredomatic.com/es-cr/personas/tarjetas/viajes/avianca-lifemiles-infinite/visa/infinite
- Blue American Express: https://www.baccredomatic.com/es-cr/personas/tarjetas/destacadas/blue-american-expressr/american-express/blue
Product artwork identifies the card only; it does not imply a partnership or endorsement.
