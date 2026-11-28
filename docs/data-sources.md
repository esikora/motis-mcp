# Data sources: prior attempts, re-checks and related projects

Last verified: 2026-11-13/14, OpenBoards and db-timetable-mcp 2026-11-26 (`db-vendo-client` 6.11.3, Node v24.15.0, DB Timetables API 1.0.287). Read this when considering other backends, re-checking DB APIs, or editing README's "Why this exists".

## Prior attempts and why they failed

The findings in this section were first collected before the project started; see "Re-check on 2026-11-13/14" below for what was re-verified and with which versions.

**Official DB Timetable-API (free)** — https://developers.deutschebahn.com
- Only returned data for the current day (no forward-looking journey planning), and HTTP 404 "Not found" for other days. (Confirmed with real credentials on 2026-11-14: the window is roughly the rest of today plus the following night; see the re-check below.)
- *Note*: Requires a registered client ID + client secret.

**`db-vendo-client` (direct or via `db-rest`/`v6.db.transport.rest`)**
- Unofficial, reverse-engineered client for DB's app and web backends.
- Multiple backend profiles exist:
  - `dbnav` (DB Navigator app backend), `db` (DB Navigator + regio-guide RIS), `dbweb` (bahn.de web backend) all returned HTTP 452 with JSON body code "OPS_BLOCKED"
  - `dbris` — needs an API key, only exposes boards, not journeys/locations/trip()
- `v6.db.transport.rest` instance (which wraps `db-vendo-client` via `db-rest`) had its own separate availability issues (intermittent outages/503s, shared rate limit across all users of the public instance).
- The blocking applies to Node.js clients as such, not to the request content `db-vendo-client` sends (tested with a bare Node.js `fetch` using the same request; consistent with db-rest PR #82 below).

## Re-check on 2026-11-13/14: still blocked

Checked with `db-vendo-client` **6.11.3** (latest, published 2026-09-10) and Node **v24.15.0**, one request per check.

- `db-vendo-client` 6.11.3 now ships its own TLS settings (explicit cipher list, ALPN pinned to HTTP/1.1, see its `lib/request.js`), apparently to get past the fingerprinting. It does **not** help: `locations()` failed with HTTP 452 `OPS_BLOCKED` on `dbnav` and `db`, and with HTTP **403** (body still `OPS_BLOCKED`) on `dbweb` (previously 452). `dbris` throws `NotImplemented` for `locations()`, consistent with "boards only".
- Independent confirmation: the open db-rest PR [#82](https://github.com/derhuerst/db-rest/pull/82) (2026-08-29, unmerged) states that DB's Vendo endpoints "reject many direct Node.js requests based on their network/TLS fingerprint" with 403/452 `OPS_BLOCKED`, and works around it by routing all requests through a headless Chromium. Open `db-vendo-client` issues: #50 (403 Forbidden on journeys, May 2026), #46 (`dbnav`: Access Denied, Apr 2026).
- `v6.db.transport.rest` is **gone**: its hostname no longer resolves, neither via the local resolver nor via public DNS (1.1.1.1), while `transport.rest` and sibling instances like `v6.vbb.transport.rest` still resolve. The transport.rest homepage still lists it, without any notice. The `db-rest` repo itself is not archived (last push 2026-10-26).
- Official Timetables API: endpoint is live (`https://apis.deutschebahn.com/db-api-marketplace/apis/timetables/v1/...` answers HTTP 401 without credentials). The portal lists version **1.0.287** with a single **"Free"** plan ("Kostenfreie Nutzung", **60 calls/min**), so it is free, but requires registration, a DB customer account, an "Anwendung" and the `DB-Client-Id`/`DB-Api-Key` headers. Still station boards only, no journey planning. New: the portal announces that the Timetables API will be **replaced by "OpenBoards"** (free plan, 10 requests/s, `POST /arrivals` and `POST /departures`; also no journey planning); no sunset date given.
- Timetables API with real credentials (re-tested 2026-11-14 around 06:00 Europe/Berlin, API version 1.0.287 per portal, Node v24.15.0 `fetch`; the credentials live outside this repo and are never committed). Authentication via `DB-Client-Id`/`DB-Api-Key` works, and Node requests are **not** blocked here. The "current day only" finding is **confirmed and refined** for `/plan/{eva}/{YYMMDD}/{HH}` at Frankfurt(Main)Hbf (8000105): yesterday 10:00 → 404; today 06:00 and 22:00 → 200 with data (37 and 30 stops); tomorrow 00:00 → 200; tomorrow 05:00, tomorrow 10:00, +2, +3, +7 and +30 days → 404. So planned data covers roughly the rest of today plus the following night — no forward planning beyond that. `/fchg` (all known changes) returned 341 entries / 127 KB.
- Station pitfall: `/station/Berlin%20Hbf` (and `/station/BLS`) resolves to EVA **8011160**, whose `/plan` and `/fchg` return an **empty** `<timetable/>`. The trains are listed under **8098160** (`Berlin Hbf`, lower level, e.g. ICE 1104 at platform 5), which the name search does not find (`Berlin Hbf (tief)` → no results). An agent using name lookup gets empty boards for Germany's main station.
- `/plan` entries carry no `eva` attribute, while `/fchg` entries do — confirming the root cause given in db-timetable-mcp issue #28 below.
- **Realtime comparison DB Timetables vs. Transitous** (2026-11-14, Saturday 06:00–08:00, Frankfurt(Main)Hbf, single snapshot): DB `/plan` + `/fchg` listed 48 departures. On the Transitous side, `get_departures` was paged over the same window (407 entries incl. buses/trams), and trains were matched by train number (long-distance) or line + planned minute (regional; Transitous names them e.g. `RB68 (15305)`). Results:
  - 47 of 48 matched. The missing one was an S7 at 06:00, likely already departed when Transitous was queried.
  - Delay identical (±1 min) for 36. Different for 1: ICE 1555 was +12 min in DB (with 2 disruption messages) and +0 in Transitous. For 10, Transitous had no realtime value while DB had one (mostly +0).
  - Platforms: no contradictions, but several regional trains have no platform in Transitous.
  - The one cancellation (RB41) is shown in both.
  - DB had disruption messages on 6 departures; Transitous remarks were not compared.

  Conclusion: DB's first-hand realtime is somewhat more complete, but the sources rarely disagree. The evidence is thin (one station, a quiet morning). See the decision in `BACKLOG.md`.
- **Second run** with `scripts/compare-db-realtime.mjs` (2026-11-14, 07:00–08:00, Frankfurt(Main)Hbf, Node v24.15.0):
  - All 25 DB departures were matched.
  - Delay identical for 18. Different for 2: ICE 1555 was +29 in DB vs. +27 in Transitous; RB82 was +3 in DB (with 2 messages) vs. +0. For 5, Transitous had no realtime value.
  - One **platform difference**: RE30 was at platform 15 in DB vs. 14 in Transitous (a platform change only DB knew about). For 6, Transitous had no platform.
  - The cancelled RB41 was shown in both.

  This adds to the first run: DB is somewhat more up to date on delays and platform changes; still a single station and a quiet Saturday.

Conclusion: nothing has changed that would make a DB-based backend viable for a Node.js MCP server without a browser-based workaround. MOTIS/Transitous remains the right choice.

## DB OpenBoards (checked 2026-11-26)

Successor of the Timetables API. Sources: DB's announcement to Timetables API users (November 2026), the [product page](https://developers.deutschebahn.com/db-api-marketplace/apis/product/open-boards), the documentation pages [Open-API Baustein OpenBoards](https://developer-docs.deutschebahn.com/doku/apis/Open-API-Baustein-OpenBoards-14071662) and [OpenAPI Technologie](https://developer-docs.deutschebahn.com/doku/apis/openapi-10582264).

- **Timeline (announcement):** production start and parallel operation from November 2026, about six months for migration, Timetables shutdown planned for around mid-2027. No new Timetables subscriptions from the start of the parallel phase. The web pages themselves contain no migration notes (no mapping of `/plan`, `/fchg`, `/rchg`, `/station`, no dates).
- **Versions and plan:** product 1.0.213, API 1.0.3. One plan, "Free": 24/7, 10 requests per second; subscription through the marketplace after login. Authentication with the `DB-Client-Id` and `DB-Api-Key` headers (as with Timetables).
- **Endpoints:** `POST https://apis.deutschebahn.com/db-api-marketplace/apis/open-boards/v1/departures` and `…/arrivals`, JSON body, e.g. `{"stopPlaceOrStation":{"evaNumbers":["8000105"]},"timeWindow":{"timeStart":"2026-10-23T13:00:00+02:00"},"maxViaStops":3,"maxEntriesPerTransportType":10,"languages":["deu"]}`.
- **Stations:** by StaDa ID (DB station), EVA number or DHID (zHV/DELFI ID). A query is widened to all stops of the same transfer area by default. DHIDs are the IFOPT-style IDs that also appear inside Transitous `de-DELFI_…` stop IDs, which might make mapping easier than with EVA numbers (not verified).
- **Options:** `transportTypes` (default all), `onlyReplacementTransports`, `noCancellations`, `includePlatformAccessibility`, `maxViaStops` (default 3), `maxEntriesPerTransportType` (default 25), `sortBy` (default: current time), `languages` (default German and English).
- **Time window:** default the next 30 minutes from `timeStart`; the pages state **no maximum** and no look-back limit (Timetables: roughly today plus the following night).
- **Content (prose, no field names on the pages):** product class, trip number, line, operator, origin/destination and direction texts, planned and realtime times and platforms, cancelled, added and withdrawn stops, via stops, references to replacement, relief, through-running and combined trains, replacement-transport info, disruption info, reasons and free texts such as delay reasons.
- **Coverage:** passenger rail in Germany only ("schwere Schiene"); no buses or trams. **No journey planning.**
- **Terms:** the terms of use of the "Web Bahnhofstafel" (bahnhof.de) apply; DB InfraGO disclaims liability for completeness and correctness. Contact: the open-data address given on the product page.
- **OpenAPI spec:** only downloadable through the marketplace UI ("OpenAPI-Dokument herunterladen" in the API's specification view); not read yet, so exact response fields are unknown.

## Related MCP servers (reviewed 2026-11-13)

Existing DB/transit MCP servers were checked before settling on MOTIS. Each one sits on one of the data sources above, or on raw GTFS without routing. Facts come from each repo's README, code and issues as of the review date; nothing below was run locally.

**[Amor216/db-mcp-server](https://github.com/Amor216/db-mcp-server)** (Python, MIT, 7 commits, last activity Jun 2026)
- Data source: the public `v6.db.transport.rest` instance (README: "free and requires no authentication"), i.e. the same `db-rest` → `db-vendo-client` stack described above. No key, no subscription.
- Tools: station search, departures, journey planning, trip details, station facilities, nearby stations — the closest feature match to this project.
- **Status 2026-11-13: not working** — its only backend, `v6.db.transport.rest`, no longer resolves (see the re-check above).
- Limitations: inherits all `v6.db.transport.rest` problems above (outages/503s, a rate limit shared across all users; README claims 100 req/min). Has a client-side 5 req/s throttle and a 5-min station cache. No handling for 452/`OPS_BLOCKED`-style blocks (would surface as a generic "bad request"). No issues filed, so no public reliability record.

**[jorekai/db-timetable-mcp](https://github.com/jorekai/db-timetable-mcp)** (TypeScript/Node, MIT, most active of the three)
- Data source: the official DB API Marketplace **Timetables API** (`/plan`, `/fchg`, `/rchg`, `/station`), i.e. the same API as our first failed attempt above.
- Requires a DB client ID + API key and a subscribed Timetables product in the DB API Marketplace. The only plan is "Free" with 60 calls/min (portal, checked 2026-11-13). The API is announced to be replaced by "OpenBoards", so this server will need a migration. Update 2026-11-26 (DB announcement to Timetables API users): OpenBoards goes live in November 2026, the Timetables API is planned to be shut down around mid-2027 after about six months of parallel operation, and no new Timetables subscriptions are accepted from the start of the parallel phase. So new users cannot set up this server until it supports OpenBoards. **Update 2026-11-26: version 3.0.0 (PR #71, merged 2026-11-23) replaced the Timetables API with OpenBoards** and needs an Open Boards subscription instead (free, 10 requests/s). Its tools are now `getDepartures`, `getArrivals`, `getStationBoard` (both directions joined) and `findStations` (a local index of German stations by name, EVA number or DS100 code); the env vars `DB_TIMETABLE_CLIENT_ID`/`DB_TIMETABLE_CLIENT_SECRET` stay. Issue #28 was closed as completed on 2026-11-23. The limitations below describe version 2 (Timetables).
- Limitations (version 2): station boards only — **no journey planning**. Planned data comes in one-hour slices per call (`/plan/{eva}/{YYMMDD}/{HH}`); stations are addressed by 7-digit EVA number. Open issue #28 (Aug 2026, v2.0.0): `getPlannedTimetable` always returns an empty stop list (the parser expects an `eva` attribute that `/plan` responses lack), so the station board silently falls back to the raw change set. Still open on 2026-11-13; last push to the repo 2026-10-17. The diagnosis matches our own API test (2026-11-14: `/plan` entries indeed lack `eva`). It is also hit by the Berlin Hbf EVA pitfall from the re-check above (empty boards for 8011160).

**[jdamcd/gtfs-mcp](https://github.com/jdamcd/gtfs-mcp)** (TypeScript/Node, MIT, actively maintained)
- Data source: user-configured static GTFS zips (imported into a local SQLite DB) plus optional GTFS-Realtime feeds. Generic, not DB-specific; ships an NYC MTA config. The only German feed is VBB, and only in its test config. DELFI/nationwide Germany is not mentioned.
- No key or subscription needed for open feeds (per-feed API-key support exists).
- Limitations: **no journey planning/routing** — stop, route, trip and arrival lookups, alerts and vehicle positions only. Requires local import and storage per feed; memory, disk and import time for a nationwide German feed (several hundred MB) are undocumented.
- A local trial with a VBB Berlin-Brandenburg configuration (VBB's stop-level static GTFS and its GTFS-RT feed, no key) did not get as far as an import (November 2026).

**Why this led to motis-mcp:** none of the three offers all of what we need: Germany-wide (and wider European) **journey planning** with realtime, no API key or subscription, no local feed import, and a backend that does not block Node.js clients. MOTIS/Transitous offers all of that, as an open-data routing engine over the same GTFS/GTFS-RT feeds (incl. DELFI and VBB). Its trade-offs are listed in README > Data source & usage policy: volunteer-run and best-effort, with a usage policy, and data quality that depends on the feeds.

## Comparing realtime with the DB Timetables API (script)

`scripts/compare-db-realtime.mjs` compares the realtime departures of one station between DB's official Timetables API and this server (Transitous). It has no dependencies beyond the repo itself and needs your own DB API credentials (free plan on the [DB API Marketplace](https://developers.deutschebahn.com/db-api-marketplace/apis/), Timetables product). DB no longer accepts new Timetables subscriptions since OpenBoards launched (November 2026), and plans to shut the API down around mid-2027; until then, existing subscriptions keep working. The script's DB side needs to be ported to OpenBoards by then (see BACKLOG.md > "Re-evaluate DB realtime").

Credentials:

- Keep them in an env file **outside the repo** (e.g. the `.env` of a local db-timetable-mcp checkout, or a file in your user profile) with `DB_TIMETABLE_CLIENT_ID=…` and `DB_TIMETABLE_CLIENT_SECRET=…`. On Windows, restrict the file to your account: `icacls <file> /inheritance:r /grant:r "%USERNAME%:R"`.
- The script reads only these two environment variables and never prints them. Load the file with Node's built-in `--env-file`.
- `.env`, `.env.*` and `*.env` are git-ignored as a safety net, but don't put credential files into the repo folder at all.

Run (after `npm run build`):

```bash
node --env-file=<path-outside-repo>/.env scripts/compare-db-realtime.mjs --eva 8000105 --query "Frankfurt(Main)Hbf" --hours 2
```

`--eva` is the DB station number, `--query` the station name for `find_stations` (or `--stop-id` to give a Transitous id directly), `--hours` the window length from the current full hour (1-6). Keep runs occasional: each one makes a few calls to both services (transitous.org usage policy, DB plan limit 60 calls/min). Record noteworthy results in this file.
