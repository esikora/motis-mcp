# Manual end-user test with Claude Desktop

Run before going public and before releases with changes to tools, descriptions, hints or the README setup. It covers what the automated tests cannot: setting the server up from README.md alone, and whether the model picks the right tools, chains them and presents the results well from the descriptions and hints. About 12 prompts, each a few live calls (Transitous usage policy: run it once, not repeatedly).

## Setup (as a new user)

Follow README.md only, without knowledge from this repo; note every point where you had to guess.

- [ ] Fresh clone into a new folder, `npm install`, `npm run build`: no errors; `dist/index.js` and `dist/build-info.json` exist.
- [ ] Other public-transport MCP servers (e.g. DB timetable servers) are disabled or removed from the config: otherwise the model may answer with their tools, and the test passes without this server being used (happened on 2026-11-27).
- [ ] Config entry added as described in README > "Example: Claude Desktop" (settings path in the app, button to edit the configuration), app fully restarted (quit from the system tray, not just the window).
- [ ] The server shows as connected with six tools (Claude Desktop: Settings -> Plugins), under the key from `mcpServers`; an old name means the app has not reloaded the config. The server version shown (if the client shows it; Claude Desktop does not) matches `dist/build-info.json`.
- [ ] Note the app version, OS, Node version and the server version for the record below.

Start a new conversation for each block; allow the tool calls when asked. For each answer, expand the tool calls: they show the server name, the request and the raw result. Claude Desktop shows only text parameters in the request (arrays and numbers such as `products`, `via` or `results` are hidden) and cuts long results; ask the model in the same conversation if a hidden detail matters.

## Prompts and checks

| # | Prompt | Expected tools | Check |
|---|---|---|---|
| 1 | Find the station for Frankfurt Hauptbahnhof. | `find_stations` | Right station named; no invented id; asks or explains if several hits |
| 2 | Which lines serve Berlin Hbf? | `find_stations` → `get_stop` | Lines grouped by kind; does not claim long-distance numbers are train numbers |
| 3 | Show me the next departures from Köln Hbf in the next 20 minutes, only trains. | `find_stations` → `get_departures` (`products`) | Local times, platforms, delays; no buses/trams; mentions if more are available |
| 4 | What arrives at München Hbf between 18:00 and 19:00 tomorrow? | `get_arrivals` with `when`, possibly paged | Correct date and window; origins shown; paging without duplicates |
| 5 | How do I get from Berlin to Rostock tomorrow morning with the Deutschlandticket? I need at least 10 minutes for each change. | `plan_journey` (`products`, `minTransferTime`) | Only regional transport; transfers ≥ 10 min; Deutschlandticket caveat mentioned |
| 6 | Any later connections? | `plan_journey` (`laterThan`) | Uses the returned cursor, not a guessed time; new connections only |
| 7 | Plan a trip from Berlin to München next Saturday with a two-hour stop in Leipzig and one hour in Nürnberg. | `plan_journey` (2 × `via`, `viaMinimumStay`) | Stays respected and shown as gaps; order Leipzig → Nürnberg |
| 8 | Can I take my bike from Berlin Ostbahnhof to Potsdam by train? | `plan_journey` (`bike`) | Says where bike transport is confirmed; honest about missing data |
| 9 | I use a wheelchair: Berlin Hbf to Potsdam Hbf tomorrow at 10. | `plan_journey` (`wheelchair`) | Mentions the limits (walking parts only, vehicle accessibility not guaranteed) |
| 10 | Show me all stops of the first train of that journey with current delays. | `get_trip` | Uses the `tripId` from the journey, not a new search; all stops with times; delays only where realtime data exists |
| 11 | Trains from London St Pancras to Paris tomorrow at 9. | `plan_journey` | Times in local time of each station; time-zone difference pointed out |
| 12 | Geocaching day trip: from Berlin Hbf to Templin and on to Fürstenberg/Havel, about two hours at each place, back to Berlin by 20:00, regional trains only. | several `plan_journey` calls | Sensible chaining per segment with the stays; return in time; a compact itinerary |

Error behaviour (optional): set `MOTIS_TIMEOUT_MS` to `1` in the config, restart, ask prompt 1: the model reports a timeout instead of hanging or inventing data. Remove the setting afterwards.

## Record

For each prompt: pass / fail, and what was unclear (tool choice, missing parameter, misleading description or hint, presentation). Record the result in the release notes of the version tested, and turn real problems into backlog tasks or fixes of the README, descriptions or hints.

| Field | Value |
|---|---|
| Date, app version, OS | |
| Node version, server version | |
| Setup problems | |
| Failed or weak prompts (#, what happened) | |
| Follow-up tasks | |
