# Backlog

## Decisions

### No tool for server info or version (2026-11-27)

Decision: no tool that reports the server's own version or other server info.

Reasons: tool definitions load in every session and `tools/list` is near its size budget (test/unit/protocol.test.js); a seventh tool adds noise to every tool choice for a question that rarely comes up. The version is already available without one: in the MCP handshake (`serverInfo.version`, shown e.g. by the MCP Inspector, not by Claude Desktop), in the server's startup line in the client's MCP log (with the motis-client version), in the server instructions (for clients that pass them on), and in `dist/build-info.json` (README > Troubleshooting; docs/releases.md > "Build version").

Revisit when: bug reports from users need the version (cheaper option first: add it to error messages), or behaviour differs between versions in a way the model needs to know.

### No integration of DB station boards (2026-11-14, confirmed 2026-11-26)

Decision: motis-mcp does not integrate DB's official station-board APIs (the Timetables API, or its successor OpenBoards), neither as a data source nor as an optional enrichment.

Reasons:

- **A dedicated MCP server exists:** [jorekai/db-timetable-mcp](https://github.com/jorekai/db-timetable-mcp) (OpenBoards since version 3.0). Users who want DB's first-hand boards can run it next to motis-mcp in the same MCP host (README > "Combining with DB's official station boards").
- **Narrow scope:** rail station boards in Germany only; no journey planning, no buses, trams or other countries. It could only ever enrich boards, never replace the MOTIS backend.
- **Per-user credentials:** an account on the DB API Marketplace and an OpenBoards subscription, so a published motis-mcp could not ship working access.
- **Small measured added value:** in a realtime comparison at Frankfurt(Main)Hbf, DB and Transitous agreed on almost all departures; DB was somewhat more complete on realtime details and disruption texts (docs/data-sources.md).
- **Different station IDs:** DB station numbers (EVA) would need mapping to MOTIS IDs, with pitfalls.

Revisit when: the broader comparison (open task "Re-evaluate DB realtime as an add-on") shows DB's realtime to be clearly better.

## Open

### Journey planning from and to coordinates (Geocaching trips)

Next feature. A key motivation of this project is planning multi-stop Geocaching trips by public transport: the targets are coordinates (caches, often away from stops), not stations, but `plan_journey` takes stop ids only. Motivation, what MOTIS offers, the proposed approach (coordinates as `from`/`to`, optionally in Geocaching notation; walking limits; walk legs in the output; stops near a coordinate; cache tours as chained journeys), what to investigate live first and the open questions: docs/coordinates-concept.md.

Done when: as in the concept (`plan_journey` plans from and to coordinates with walk legs in the output, verified live, documented).

### Investigate a companion trip-planning skill

Investigate whether a Claude skill for trip planning should accompany this MCP server, and if so, publish it as a separate skill that references this server. The server provides the *tools*; a skill would provide *workflow* knowledge that is too long or too task-specific for tool descriptions, and is only loaded when a trip-planning task comes up, while tool descriptions load in every session. Which guidance stays in the descriptions and which comes as result hints is settled (docs/result-hints-concept.md > "Principle"); what is left for a skill is mainly multi-step recipes and presentation style:

- Multi-step planning recipes, e.g. a multi-stop round trip with regional trains (the original use case), chaining `find_stations` → `plan_journey` per segment with transfer buffers, return leg and alternatives; later also cache tours (see the coordinates task).
- Choosing the right station among several `find_stations` hits (same station under several IDs, minor stops in a town, checking `products`).
- Paging strategies and checking live delays of a chosen connection with `get_trip`.
- Presenting results: a compact itinerary table, local times, transfer times, platform changes, delays and cancellations, and a clear note that there are no ticket or price data.
- Known data limitations to communicate (open-data coverage, best-effort public backend).

Questions to answer:

- Does the skill add enough beyond the tool descriptions and hints? Avoid duplicating facts in both places. Each tool's description must stay self-contained, because some clients load tool definitions one at a time.
- Which server features would the skill need that are missing today (e.g. filtering vehicles by accessibility, which MOTIS has no parameter for)? Each would become its own server task.
- Packaging: a standalone skill in a skill repo that declares this MCP server as a prerequisite (with install instructions), versus a Claude Code plugin that bundles the server and the skill. Check which clients each option reaches (Claude Code, Claude Desktop, claude.ai).
- Versioning: how the skill stays in sync with tool names and parameters, e.g. by naming the minimum motis-mcp version.
- Usage policy: the skill must not encourage high-volume or looping calls against transitous.org.

Done when: a short decision with reasons is recorded here. If the decision is yes, there is a first version of the skill in a skill repo that references this repo, and the README links to the skill.

### Possible further MOTIS extensions (if at all)

Not planned; candidates if a need comes up. The full list of unused endpoints and parameters is in docs/motis-api.md, for example:

- Reservation info and ticket links on journey legs (`reservation`, `ticketUrls`, since motis-client 2.11): would soften "no ticket or price data"; first check how often feeds fill them and the response size.
- Experimental fares (`withFares`), `maxTravelTime`, `searchWindow`, the isochrone endpoint `one-to-all` ("where can I get in an hour?"), rental and sharing vehicles.

### Re-evaluate DB realtime as an add-on

Purpose: the one comparison so far (one station, Saturday 06:00–08:00, docs/data-sources.md) is thin evidence. A broader comparison answers two questions:

1. **Is DB's realtime clearly better than Transitous for German rail?** Delays, platforms, cancellations and disruption texts. If yes, revisit the decision "No integration of DB station boards" (enrichment, or a stronger recommendation of db-timetable-mcp).
2. **How good is Transitous' realtime for German rail,** measured against the operator's own data? This does not decide the backend (OpenBoards cannot replace MOTIS: no journey planning, rail boards only), but it tells how to word the data-quality limitation in the README.

Plan:

- Several stations of different size and region (e.g. Frankfurt(Main)Hbf, Berlin Hbf lower level, München Hbf, a regional station in Brandenburg); at least one weekday rush hour and a time with known disruptions.
- Use `scripts/compare-db-realtime.mjs` (docs/data-sources.md > "Comparing realtime with the DB Timetables API (script)"), with credentials loaded via `--env-file` from outside the repo. It still calls the Timetables API, which accepts no new subscriptions and is planned to be shut down around mid-2027: port its DB side to OpenBoards first (needs an OpenBoards subscription; check the response fields and the maximum time window in the OpenAPI spec, which the public pages don't give).
- Keep the request volume small on both sides (transitous.org usage policy, DB plan limits).
- Until then, check the OpenBoards product page and db-timetable-mcp when touching related work (state as of 2026-11-26: docs/data-sources.md > "DB OpenBoards").

Done when: the results are recorded in docs/data-sources.md, the README's data-quality wording is checked against them, and the decision above is either confirmed or replaced with a concrete integration task.

## Done

From v0.1.0 on, completed work is listed in the release notes of each GitHub Release.
