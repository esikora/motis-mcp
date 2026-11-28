# Concept: journey planning from and to coordinates

Status: proposed 2026-11-27, not started. Backlog task: "Journey planning from and to coordinates (Geocaching trips)". Read this before working on that task.

## Motivation

A key motivation of this project is planning multi-stop Geocaching trips by public transport. The targets are coordinates (caches), often away from any stop, not stations. Today `plan_journey` only takes stop ids: an agent has to guess a nearby stop, cannot see the walk to the cache, and cannot tell whether a cache is reachable within a reasonable walk.

## What MOTIS offers

All in the `plan` endpoint already used by `plan_journey` (parameters: docs/motis-api.md > `plan`), plus the `stop` endpoint used by `get_stop`:

- `fromPlace`/`toPlace` as `lat,lon` (optionally `lat,lon,level`) instead of a stop id.
- First and last mile: `preTransitModes`/`postTransitModes` (default `WALK`; also `BIKE`, sharing, car) with `maxPreTransitTime`/`maxPostTransitTime` (seconds, default 900 = 15 minutes each, capped by the server config `street_routing_max_prepost_transit_seconds`).
- Direct connections without transit: `directModes` (e.g. `WALK`, `BIKE`) with `maxDirectTime` (default 1800 = 30 minutes, capped by `street_routing_max_direct_seconds`). Transit connections slower than the fastest direct one are dropped; the response lists direct connections separately (`direct`), only on the first page.
- `maxMatchingDistance`: how far a coordinate may be from the street network (capped by `max_max_matching_distance`), relevant for caches off paths.
- Stops around a coordinate: the `stop` endpoint with `center` + `radius` (and `exactRadius`); `geocode` can prefer results near a coordinate (`place` + `placeBias`).
- `via` takes stop ids only.

## Proposed approach

1. **Coordinates as start and destination.** `from` and `to` of `plan_journey` accept a stop id or coordinates. Format to decide: an object `{ lat, lon }` or the string `lat,lon`. Optionally the server also parses the Geocaching notation in degrees and decimal minutes (`N 52° 31.234 E 013° 22.345`), since converting it is a common source of agent errors; invalid or ambiguous input is rejected before any network call.
2. **Walking limits.** A parameter for the longest walk to the first and from the last stop, in minutes (maps to `maxPreTransitTime`/`maxPostTransitTime`), with a default above MOTIS' 15 minutes if Transitous allows it, and a maximum at Transitous' cap. Bike as first/last mile together with bike transport (`bike`) is a possible later step.
3. **Walks in the output.** The walk legs from and to the coordinates appear like the existing walking legs (duration, distance; no geometry). A coordinate place has no id or name: show it as the given coordinates. When walking the whole way is faster than any connection, the result says so (direct connection, or a hint) instead of returning nothing.
4. **Stops near a coordinate.** One of the existing tools also searches around a coordinate (the `stop` endpoint with `center` + `radius`, or `find_stations` with a position), e.g. to choose a start or end point near a group of caches. Which tool, and how results are ranked and capped (hard rule 2), is to be decided.
5. **Cache tours.** Since `via` takes stop ids only, a tour of several caches is a chain of separate journeys (coordinate → coordinate, the next one starting after the visit). A result hint can say so when coordinates are used; a recipe for whole tours fits the companion skill (backlog task).

## To investigate first

A few live calls (about five; live calls are rationed, see AGENTS.md rule 3) before implementing:

- What Transitous returns for coordinates far from any stop (a forest cache): walk legs, their fields, `direct`, errors.
- The effective caps on Transitous for `maxPreTransitTime`/`maxPostTransitTime` and `maxDirectTime` (does a larger value take effect, or is it silently capped?), and for `maxMatchingDistance`.
- How a coordinate place appears in the response (name such as `START`/`END`, no `stopId`) and its time zone (needed for station-local times; docs/backend-behaviour.md).
- Response size with long walks (`detailedLegs=false` should still drop the geometry).
- The `stop` endpoint by `center` + `radius`: result size and order (by distance?).

## Open questions

- Coordinate format in the interface (object vs. string) and whether to parse the Geocaching notation in the server.
- Default and maximum walking time.
- Which tool gets the search around a coordinate.
- Privacy: coordinates go to Transitous like stop ids today; worth a sentence in the README, since cache coordinates (especially of mystery caches) can be sensitive to some users.

## Done when

`plan_journey` plans from and to coordinates with the walk legs in the output, verified live with a cache-like target away from stops, and documented in the tool description, the result hints and docs/backend-behaviour.md.
