# FAIRY 结印防线 · 3D (`fairy_seal_3d`)

Mechanically enforced rules (DOM ID & null-safety, asset existence, dual-backend route & offline JSON parity, `pythonw` + Range `206` support, Electron pure-game packaging, spoiler keywords, secret hygiene) live in `tools/checks/check_all.mjs`.

## Irreducible Judgment Calls
- **Dual-backend parity**: Keep `server.py` (web/showcase) and `electron/local_server.js` (pure-game desktop exe) aligned; both must work offline without `.env` keys.
- **Spoiler boundary**: `showcase.html` and promotional animations target new viewers — show only the 3 ending titles; never reveal unlock conditions, debate logic flaws, or finale voice clips.
- **Projection & transitions**: Optimize `showcase.html` for large-screen projection (large typography, zero clutter). Boss arrival and defeat must use slow black-fade pacing rather than abrupt panel switches.

## Verification Gate
- `npm run check`
