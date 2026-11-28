# Architecture and adding tools

Last reviewed: 2026-11-28. Read this when adding or changing a tool, touching `run()` or startup code in `src/index.ts`, or restructuring `src/`.

## Overview

Source files, compiled to `dist/`:

- `src/index.ts`: the server: configuration, `run()`, the six tool registrations and their descriptions.
- `src/motis.ts`: the request layer over the generated MOTIS API client `@motis-project/motis-client` (base URL, User-Agent, request timeout, errors).
- `src/compact.ts`: pure functions from raw MOTIS responses to the compact tool output (unit-tested offline, and against golden outputs).
- `src/products.ts`: transport kinds and their MOTIS modes (filter, line products, station products).
- `src/hints.ts`: situational result hints for agents.
- `src/about.ts`: what the server reports about itself: versions, backend and data attribution, as the server instructions, the attribution line at the end of every tool result and the startup line (one source, so they always agree).

`src/index.ts`:

1. Reads `MOTIS_BASE_URL` (default `https://api.transitous.org`; point it at a self-hosted [MOTIS](https://github.com/motis-project/motis) instance if needed) and `MOTIS_TIMEOUT_MS` (default 20 s).
2. Creates the request layer with `createMotis({ baseUrl, userAgent, timeoutMs })`. The User-Agent `motis-mcp/<version> (+<repo URL>)` is required by Transitous' usage policy. `<version>` (also in the MCP server info) comes from `dist/build-info.json`, written by `npm run build` (docs/releases.md > "Build version").
3. Registers 6 MCP tools on an `McpServer`, each one MOTIS endpoint: `find_stations` → `geocode`, `get_stop` → `stop`, `get_departures`/`get_arrivals` → `stoptimes`, `plan_journey` → `plan`, `get_trip` → `trip`. Each handler builds the MOTIS query itself, maps the raw response through the matching `compact*()` function, and is routed through `run()`, which applies the `MOTIS_TIMEOUT_MS` timeout, JSON-stringifies the result as the tool's text content, adds result hints, and turns thrown errors into `isError: true` results instead of letting them crash the process. All tools carry `readOnlyHint`/`openWorldHint` annotations. Which parameters each endpoint gets, and why (e.g. `detailedLegs=false`, `withAlerts=false`, `radius=300`), is in `docs/backend-behaviour.md` > "MOTIS requests".

   **Keep responses compact.** Raw responses are large: a 30-minute departure board at Berlin Hbf is far beyond MCP hosts' tool-output limits (Claude Code: ~25k tokens). Boards are additionally capped by `results` (default 20; one more entry is kept so the result can carry `moreAvailable: true`). New tools must go through a compaction function too.
4. Connects over `StdioServerTransport` and writes the startup line to stderr: versions, backend, timeout and the data attribution.

   **Server instructions.** The `initialize` result carries `instructions` (`serverInstructions()` in `src/about.ts`): the server and motis-client versions and the data attribution (Transitous and OpenStreetMap, as their usage policy requires; another MOTIS instance is named instead of Transitous), with the request to tell the user once per session. They load in every session like the tool definitions, so keep them short. Not every client passes them to the model: Claude Desktop does not (desktop test, 2026-11-28), so `run()` also appends the attribution as the last hint of every tool result (`attributionHint()`): a keyed line `attribution: …` with Markdown links (the log keeps plain URLs), data rather than a command, without the versions; every tool description ends with the same short note announcing the result format, the hints block and that crediting the attribution once is enough (`RESULT_NOTE`), so the model meets the block as intended server output, not as unannounced advice inside a tool result. Per result, because a client can keep one server process for many conversations, so the server cannot tell when a conversation starts.

`@motis-project/motis-client` ships its own TypeScript types (generated from MOTIS' OpenAPI spec). `src/compact.ts` still reads responses loosely (`any`), because fields can be missing.

## Request layer and errors

`src/motis.ts` calls the generated endpoint functions with `throwOnError: false`, so it gets `{ data, error, response }` and can turn an HTTP error into a `BackendError` whose message carries MOTIS' error text and the status, e.g. `Backend error: unknown feed id "" (HTTP 400)`. With `throwOnError: true`, the generated client would throw the bare error body (a plain object, without status). Each request gets an `AbortSignal` timeout slightly longer than `MOTIS_TIMEOUT_MS`, so a hanging request is actually aborted after `run()` has reported the timeout to the agent.

Array parameters are passed as one comma-separated string (e.g. `transitModes`, `mode`): the generated client would send arrays as repeated parameters. The generated client does no retries and no throttling; neither does this server (the agent decides whether to retry).

## stdout is JSON-RPC only

MCP stdio transport requires stdout to carry nothing but JSON-RPC. All diagnostics must go to stderr (`console.error`, never `console.log`).

Dependencies can break this: a library that prints anything to stdout (a warning on a failed HTTP request, a debug trace) corrupts the stream, and the client silently disconnects. The current dependencies don't (checked: no `console` calls in `@motis-project/motis-client` and `@hey-api/client-fetch`). As a defence, `src/index.ts` overrides `console.log = console.error` at startup. This is safe because the MCP SDK's `StdioServerTransport` writes JSON-RPC via `process.stdout.write` directly, never via `console.log`. Do not remove the override.

Rules for new dependencies (and major upgrades of existing ones):

- Check the package for writes to stdout (`console.log`, `console.info`, `console.debug`, `process.stdout.write`), including error, retry and debug paths, not only the happy path.
- If it writes to stdout, wrap the calls or redirect its output to stderr (e.g. through a logger option, or by not using that code path). The `console.log` override catches only `console.log`, not `process.stdout.write` or other `console` methods.
- Then run the manual stdout check (see `docs/testing.md`).

Before shipping any change that touches request handling or logging, re-run the manual stdout check (see `docs/testing.md`) and confirm `out.log` contains only JSON-RPC lines.

## Result hints

`run(fn, hints?)` takes an optional function from `src/hints.ts` that maps the compact result (and the tool arguments, via a closure) to short advice for the agent. After the JSON, `run()` adds a second text block `Hints:\n- …` with those hints and, always last, the attribution line (`attributionHint()` in `src/about.ts`), so every successful result has the block. Situational advice belongs there, not in the tool descriptions: every client loads the definitions in every session, and a budget test in `test/unit/protocol.test.js` caps `tools/list`. Concept: `docs/result-hints-concept.md`; triggers: `docs/backend-behaviour.md` > "Result hints".

## Adding a tool

Follow the existing pattern in `src/index.ts`: `server.registerTool(name, { title, description, inputSchema: { ...zod fields... }, annotations }, async (args) => run(async () => compactX(await motis.endpoint({ ...query }))))`, with a matching `compactX()` in `src/compact.ts` plus tests in `test/unit/compact.test.js`, and, if the endpoint is new, a recorded raw response in `test/fixtures/motis/` with a golden output (see `docs/testing.md`). Add the endpoint to `src/motis.ts`. Keep Zod schemas minimal — required params as non-empty strings, everything else optional with bounds (`.int().min().max()`, `isoDateTime` for times) and a sensible default applied in the handler (see `duration ?? 30` for the boards). Check the endpoint's parameters for response-size switches (geometry, alerts) and turn off what the compaction drops.
