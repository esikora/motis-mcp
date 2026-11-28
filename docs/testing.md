# Testing

Last reviewed: 2026-11-14. Read this when writing or changing tests, or when changing request handling or logging.

Both test scripts (`npm test`, `npm run test:smoke`) run `npm run build` first via `&&`, so `dist/index.js` is always fresh.

## Test suites

`test/helpers/mcp-client.js` is a minimal MCP stdio test client: spawns `dist/index.js`, speaks newline-delimited JSON-RPC over stdin/stdout, and keeps every raw stdout line so tests can assert none of it is non-JSON (this is the regression test for the stdout-pollution bug described in `docs/architecture.md`).

- `test/unit/protocol.test.js` — offline: handshake, `tools/list` shape and annotations, invalid-input rejection (verified to happen entirely client-side, before any network call, via the SDK's Zod validation or the handler's own pre-checks), the request timeout (against a local `http` server that never answers, via `MOTIS_BASE_URL`), and the stdout-is-JSON-RPC-only invariant. Safe to run as often as you like.
- `test/unit/compact.test.js` — offline: the parsing and compaction rules in `src/compact.ts`, on small hand-built raw MOTIS objects: realtime/delay, cancellations, platforms, remarks, parent station IDs, arrivals' origin, walking distances, bike/wheelchair flags, page cursors, and the station-local time conversion (`toZone()`, DST, non-whole-hour offsets, missing/unknown zones → German time).
- `test/unit/golden.test.js` — offline: every tool's **complete output** (JSON and hints) for the recorded responses in `test/fixtures/motis/`, compared with `test/fixtures/golden/`. The last hint of every result (the attribution line) is left out of the comparison, since it names the test backend's URL, whose port changes with every run (`goldenHints()` in `test/helpers/fixture-backend.js`); `test/unit/about.test.js` and the protocol test check it instead. To change an output on purpose: `npm run build && node scripts/record-golden.mjs` (`--diff` only lists which outputs differ), then review the diff before committing. The fake backend and the list of golden calls are in `test/helpers/fixture-backend.js`.
- `test/unit/hints.test.js` — offline: every result hint in `src/hints.ts` fires on its trigger and stays silent otherwise. `protocol.test.js` additionally checks the `Hints:` block end to end (bike search without journeys, no stops found, London/Paris zones) and that `tools/list` stays within its size budget.
- `test/unit/products.test.js` — offline: the transport kinds in `src/products.ts` (MOTIS modes per product, Deutschlandticket set, coach vs. bus, all products → `TRANSIT`, station products from `modes`). `protocol.test.js` additionally checks the request parameters (`transitModes`, `maxTransfers`, `minTransferTime`, `pageCursor`, `via`, `viaMinimumStay`, `requireBikeTransport`, `pedestrianProfile`, board `mode`) against a local recording server.
- `test/unit/links.test.js` — offline: every relative link in the tracked Markdown files points to an existing file, plus the extraction and classification rules of `scripts/check-links.mjs`. The external links are checked by that script over the network: `npm run check:links`, and weekly by `.github/workflows/links.yml` (README-DEV > "Continuous integration").
- `test/fixtures/motis/` — trimmed **raw** MOTIS API responses: London St Pancras board and London→Paris journey (recorded 2026-11-14), Berlin Hbf geocode, departures and arrivals, stop with its routes (recorded 2026-11-27), Berlin→Leipzig journey and an ICE trip (recorded 2026-11-26; route geometry removed, boards cut to 25 entries). The golden and end-to-end tests serve them from a local fake backend (`MOTIS_BASE_URL`). Re-record them (and review the golden diff) if the MOTIS API version changes (currently `/api/v1/geocode`, `/api/v6/stoptimes`, `/api/v6/plan`, `/api/v6/trip`).
- `test/smoke/remote-api.test.js` — **live**, hits the real Transitous backend, as one chained user story rather than isolated pings: `find_stations` resolves "Berlin Hbf" and separately "München Hauptbahnhof" (station IDs are opaque and change over time, see `docs/backend-behaviour.md` > "Station/stop IDs", so both ends are resolved live) → `get_stop` for the origin (asserting `tz`, products, S-Bahn lines, at most 50 lines per product and the output size) → `get_departures` for the origin (asserting German-time offsets) → `find_stations` + `get_departures` for London St Pancras (asserting UK-time offsets and `tz`) → `plan_journey` between the two → `plan_journey` again with its `laterRef` as `laterThan`, the Deutschlandticket `products` set and `minTransferTime: 10` (asserting later departures, only allowed products and transfers of at least 10 minutes) → `find_stations` Ingolstadt Hbf and Bremen Hbf + `plan_journey` with `minTransferTime: 30` (no direct train, so every journey must have a transfer, each of at least 30 minutes) → `find_stations` Leipzig Hbf and Nürnberg Hbf + `plan_journey` via both with `viaMinimumStay: [60, 30]` (asserting the stays, Nürnberg after Leipzig) → `find_stations` Potsdam Hbf + `plan_journey` with `bike` and `wheelchair` (asserting `bikesAllowed: true` on every transit leg; Berlin → München has no bike data) → the real `tripId` of a leg from that journey (if any leg has one; otherwise the step calls `t.skip()`) feeds `get_trip`. Each test asserts its required upstream state exists before making its own network call, so a failure early in the chain fails fast or skips instead of making more calls. Not part of `npm test`; don't wire it into a tight loop/CI cron — transitous.org is a volunteer-run community service with a real usage policy (see README). A failure can mean either a real regression or the public instance being temporarily down (best-effort, no uptime guarantee).

## Manual stdout check

For ad-hoc manual wire inspection beyond what the test suite covers, pipe raw JSON-RPC lines into the built server directly (macOS/Linux/bash/zsh, or Git Bash on Windows):

```bash
node dist/index.js < requests.jsonl > out.log 2> err.log
```

Native Windows PowerShell doesn't support `<` input redirection the same way; use this instead:

```powershell
Get-Content requests.jsonl -Raw | node dist/index.js > out.log 2> err.log
```
