# MOTIS API overview and what motis-mcp uses

Last reviewed: 2026-11-27, against `@motis-project/motis-client` 2.11.4 (generated from MOTIS' OpenAPI spec; endpoint functions in its `services.gen.d.ts`, parameters in `types.gen.d.ts`). Read this when considering a new tool or parameter, or when upgrading `motis-client`. Which values motis-mcp sends, and why, is in `docs/backend-behaviour.md` > "MOTIS requests".

The public instance is `https://api.transitous.org` (Transitous). MOTIS versions its endpoints individually (`/api/v1/…`, `/api/v6/…`); `experimental` and `debug` endpoints can change without a version bump.

## Endpoints

| Endpoint | Client function | Purpose | motis-mcp |
|---|---|---|---|
| `GET /api/v1/geocode` | `geocode` | Search stops, addresses and POIs by text (autocomplete) | **`find_stations`** (stops only) |
| `GET /api/v1/reverse-geocode` | `reverseGeocode` | Nearest addresses/stops for a coordinate | no |
| `GET /api/v6/stop` | `stopInfo` | A stop's place and all routes (lines) serving it, no times | **`get_stop`** |
| `GET /api/v6/stoptimes` | `stoptimes` | Departures/arrivals of a stop (board) | **`get_departures`, `get_arrivals`** |
| `GET /api/v6/plan` | `plan` | Journey planning, door to door or stop to stop | **`plan_journey`** |
| `POST /api/v6/plan` | `planPost` | Same, with client-computed first/last-mile offsets in the body | no |
| `GET /api/v6/trip` | `trip` | One vehicle run as an itinerary with all stops | **`get_trip`** |
| `GET /api/v6/refresh-itinerary` (+ POST) | `refreshItinerary`, `refreshItineraryPost` | Rebuild an itinerary from its id with current realtime data (experimental) | no |
| `GET /api/v6/one-to-all` | `oneToAll` | All stops reachable from one stop within a time (isochrone) | no |
| `GET /api/v1/one-to-many` (+ POST) | `oneToMany`, `oneToManyPost` | Street routing durations from one place to many | no |
| `GET /api/experimental/one-to-many-intermodal` (+ POST) | `oneToManyIntermodal`, `oneToManyIntermodalPost` | Same with public transport | no |
| `GET /api/v6/map/trips` | `trips` | Vehicles moving in a map area and time frame (with shapes) | no |
| `GET /api/v6/map/stops` | `stops` | Stops in a map area | no |
| `GET /api/v1/map/initial`, `/api/v1/map/levels` | `initial`, `levels` | Map start view; building levels in an area | no |
| `GET /api/experimental/map/routes`, `…/route-details` | `routes`, `routeDetails` | Routes in a map area; one route with stops and shape | no |
| `GET /api/v1/rentals` | `rentals` | Bike/scooter/car sharing providers, stations, vehicles | no |
| `GET /api/v1/health` | `health` | Server health | no |
| `GET /api/debug/transfers` | `transfers` | Transfers of a stop (debugging) | no |

Map, rental and street-routing endpoints serve map apps and door-to-door routing; motis-mcp works with stops and stations only.

## Parameters of the endpoints in use

**Used** = set by motis-mcp (fixed or from a tool parameter). Everything else stays at MOTIS' default.

### `geocode` (`find_stations`)

- Used: `text`, `type=STOP`, `numResults`.
- Not used: `language`, `mode` (filter by transport mode), `place` + `placeBias` (prefer results near a coordinate), `min`/`max` (bounding box).

### `stop` (`get_stop`)

- Used: `stopId`.
- Not used: `center` + `radius` (search by coordinate), `exactRadius`, `language`.
- Response: `place` and `routes` (one entry per route and feed, e.g. 240 at Berlin Hbf: 64 KB, with 108 distinct line names). `get_stop` returns the line names, grouped by product and capped at 50 per product. Route names follow each feed's model (line numbers, train numbers or bare products; docs/backend-behaviour.md > "Response parsing").

### `stoptimes` (boards)

- Used: `stopId`, `time`, `window`, `arriveBy`, `direction=LATER`, `radius=300`, `mode`, alerts at their default (on).
- Not used: `n` (minimum number of events), `pageCursor` (decided against: docs/backend-behaviour.md > "Board and journey limits"), `fetchStops` (next/previous stops per entry, experimental), `both` (departures and arrivals together), `center`, `exactRadius`, `language`, `realtimeMode`, `withScheduledSkippedStops`.

### `plan` (`plan_journey`)

- Used: `fromPlace`, `toPlace` (stop ids), `time`, `arriveBy`, `pageCursor`, `numItineraries`, `transitModes`, `maxTransfers`, `minTransferTime`, `via`, `viaMinimumStay` (up to 2), `requireBikeTransport`, `pedestrianProfile` (`FOOT`/`WHEELCHAIR`), `detailedLegs=false`.
- Not used, possibly useful for agents later:
  - coordinates as `fromPlace`/`toPlace` (`lat,lon`), with `preTransitModes`/`postTransitModes`/`directModes` (walk, bike, car, rental, on-demand) and their time limits (`maxPreTransitTime`, `maxPostTransitTime`, `maxDirectTime`);
  - `maxTravelTime`, `searchWindow`, `timetableView`, `additionalTransferTime`, `transferTimeFactor`;
  - `noCompulsoryReservation`, `luggage`, `passengers`, `withFares` (experimental fares), `language`.
- Not relevant: car/truck routing (`requireCarTransport`, `vehicle*`), rental filters (`*Rental*`), speeds and cost tuning (`pedestrianSpeed`, `cyclingSpeed`, `elevationCosts`, `fastest*`), `algorithm`, `timeout`, `realtimeMode`, debugging and output options (`detailedTransfers`, `joinInterlinedLegs`, `numLegAlternatives`, `maxItineraries`, `maxMatchingDistance`, `radius`, `useRoutedTransfers`, `slowDirect`, `withScheduledSkippedStops`).
- Response fields not used yet: `reservation` and `ticketUrls` on legs (since 2.11), fares.

### `trip` (`get_trip`)

- Used: `tripId`, `detailedLegs=false`.
- Not used: `joinInterlinedLegs`, `language`, `withScheduledSkippedStops`.
