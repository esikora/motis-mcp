# Concept: shorter tool definitions, situational hints in results

Status: implemented 2026-11-26 (`src/hints.ts`; result 15,207 → about 10,000 characters). Proposal of 2026-11-15 below, with one deviation: hints come as a second text block, not as a `hints` field (see "Shape"). Do it together with or before the companion-skill investigation, because both decide where usage guidance lives.

## Problem

MCP clients send every tool's name, description and parameter schema to the model in every session where the server is connected, whether or not the conversation is about trips. On 2026-11-15 the six definitions in `tools/list` came to 15,207 characters (about 4,000 tokens):

| Tool | Description | Parameter descriptions | Whole definition (JSON) |
|---|---|---|---|
| `find_stations` | 1,064 | 104 | 1,584 |
| `get_stop` | 177 | 59 | 567 |
| `get_departures` | 1,189 | 833 | 2,741 |
| `get_arrivals` | 1,181 | 827 | 2,723 |
| `plan_journey` | 1,276 | 3,590 | 6,129 |
| `get_trip` | 973 | 152 | 1,456 |

Much of that text is advice for situations that occur in a minority of calls (an empty board, a bike search without results, a fuzzy station match). Some clients defer tool definitions and load them one at a time (e.g. Claude Code when many tools are connected), but most load them all; the server cannot control this.

## Principle

Keep in the definition what the model needs to **call the tool correctly**; deliver advice for **what to do with the result** in the result, and only when it applies.

- **Stays in the definition:** what the tool does and when to use it instead of another; every parameter's meaning, default, limits and exclusions; recipes needed to build a call (e.g. the Deutschlandticket `products` set); the ID rules (opaque, don't guess or reuse); the input-time offset rule. Each tool stays self-contained, because a client may load only one definition.
- **Moves into results:** situational guidance, as a short `hints` list (plain sentences, a few at most) that is present only when its trigger fires.
- **Moves into the skill (if it is built):** multi-step recipes and presentation style, e.g. round trips, choosing among several stations, itinerary tables.

Rejected alternatives:

- A `help` tool or `help` argument: agents rarely call it on their own, each call costs a round trip, and a help tool adds a definition of its own.
- Server `instructions` (initialize response): also loaded in every session, so no saving.
- MCP prompts/resources: few clients use them without the user picking them.
- Detailed help on invalid arguments: cheap, but small benefit. Errors are already clear, and most validation happens in the MCP SDK before our code runs. Possible later add-on.

## Inventory of current description content

| Content | Today in | Target |
|---|---|---|
| Fuzzy matching, top hit may be an odd sub-entity or minor stop; check `name`/`products` | `find_stations` | hint when the top hits' names differ noticeably from the query |
| Same station under several IDs; compare by name/coordinates | `find_stations` | hint when the result contains several hits with the same name |
| IDs are opaque, never guess, hardcode or reuse | all | stays (call semantics) |
| Board limits, `moreAvailable`, paging via `when`, dedupe by `tripId` | boards | parameter semantics stay short; paging how-to as hint when `moreAvailable: true` |
| Few or no entries means the window is too short | boards | hint when a board has fewer than ~3 entries |
| Related stops of large stations; entry `stop` may differ from the queried ID | boards | stays, shortened (explains the output shape) |
| Time note: station-local times, `tz`, presentation rule, delays in seconds, omitted fields | 4 tools | one short sentence stays (output format); presentation rule as hint only when the result contains a stop outside the Europe/Berlin zone |
| Paging with `laterRef`/`earlierRef` | `plan_journey` | stays in the parameter descriptions; the long sentence in the tool description goes |
| Deutschlandticket set and its caveats | `plan_journey` | set stays; caveats as hint when exactly that set was used |
| Bike data is patchy; say so and offer unfiltered journeys | `bike` | hint when `bike: true` returned no journeys |
| Missing `wheelchairAccessible` means unconfirmed; ask the operator; consider `minTransferTime` | `wheelchair` | hint when `wheelchair: true` was set |
| Via stay is the gap between the legs | `via` | hint when `via` was set |
| `maxTransfers` too low can hide journeys | `maxTransfers` | hint when `maxTransfers` was set and no journeys came back |
| Trip covers the whole run, not just the leg; trip IDs encode the date | `get_trip` | stays, shortened |
| No ticket/price data | `plan_journey` | stays (one clause; prevents wrong expectations) |

Expected result: definitions of about 8,000–9,000 characters (roughly 1,500–2,000 tokens saved per session). This is an estimate, to be measured.

## Design

- **Where hints are made:** in the handlers in `src/index.ts` (they know the arguments) with pure helper functions in a new `src/hints.ts` (unit-testable). `src/compact.ts` stays a pure response projection.
- **Shape:** ~~an optional top-level `hints: string[]` in the compact result~~. As implemented: a second text block in the tool result, `Hints:` followed by one line per hint, present only when a hint fires. Reason: `find_stations` returns a list, so a field would have changed its shape, and every JSON result now stays exactly as before. Each hint is one or two sentences, written as advice to the agent ("No journeys with confirmed bike carriage. Tell the user, and offer to search without `bike`."). No hint is repeated for every entry.
- **Budget guard:** a unit test that fails when `tools/list` grows beyond a set limit (e.g. 10,000 characters), so that new options don't silently bring the size back. Raise the limit deliberately when needed.
- **Budget history** (as implemented): 10,500 at the start, 11,000 on 2026-11-27 for the `get_stop` lines, 11,500 on 2026-11-28 for the result note in every tool description (it announces the hints block, incl. the attribution line; about 420 characters). Each raise was a deliberate decision with the maintainer, recorded in the test comment.
- **Sync rule:** AGENTS.md hard rule 7 ("facts agents need at call time live in the tool descriptions and in docs/backend-behaviour.md") extends to hints: `docs/backend-behaviour.md` lists which hint fires when.

## Tests

- Unit tests for each hint trigger in `src/hints.ts` (fires / does not fire).
- Protocol tests against the local fake backend: e.g. an empty `/plan` response with `bike: true` returns the bike hint; the London fixture returns the time-zone hint, a Berlin-only board doesn't.
- The budget test for `tools/list`.
- Smoke test: no new live calls needed; optionally assert the time-zone hint on the existing London step.

## Steps

1. Measure and record the baseline (table above), add the budget test with the current size.
2. Add `src/hints.ts` and the hints, one trigger at a time, with tests.
3. Shorten the descriptions; lower the budget limit to the new size plus a margin.
4. Docs: backend-behaviour (hint list), architecture (where hints are made), testing, AGENTS.md rule 7, BACKLOG.
5. Then decide the skill question with the remaining guidance in view.

## Relation to other tasks

- **Companion skill:** the inventory above decides what the skill could take over; do this first or together.

## Open points

- ~~The name of the field (`hints` vs. `notes`)~~: settled by the implementation, hints come as a second text block starting with `Hints:`, not as a field (see "Shape").
- Whether agents act on hints: **confirmed for Claude Desktop** in the manual desktop test (docs/desktop-test.md, 2026-11-27/28). Prompt #9 followed the wheelchair hint (set aside a leg without `wheelchairAccessible`, advised confirming with the operator); prompt #11 used the time-zone and name-mismatch hints. Not yet seen: the hint for empty bike results (prompt #8 still returned S-Bahn journeys, so it did not fire), and any client other than Claude Desktop. Optional check: one `plan_journey` with `bike: true` for Berlin → München (no journeys on 2026-11-14) in Claude Desktop or Claude Code.
- Thresholds: what counts as "few entries" on a board, and as a name "differing noticeably" from the query.
