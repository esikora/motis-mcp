# AGENTS.md

Guidance for AI coding agents in this repository. Deliberately short: details live in the files under "Repo map" — read them when the task matches their "read when" note.

## What this is

A local MCP (Model Context Protocol) server, stdio transport, that exposes German (and wider European) public transport data. It calls the MOTIS API **directly** through the generated client `@motis-project/motis-client` — no extra service, no Docker container — against the public [transitous.org](https://transitous.org) instance by default (a community-run, open-data routing engine). DB's own APIs were tried first and rejected (Node.js clients are blocked, or no journey planning); see `docs/data-sources.md`.

## Repo map

| Path | What | Read when |
|---|---|---|
| `src/index.ts` | The server: startup, `run()`, the 6 tool registrations and descriptions | changing a tool or its description |
| `src/motis.ts` | MOTIS request layer: base URL, User-Agent, timeout, errors | changing requests or error handling |
| `src/compact.ts` | Raw MOTIS responses → compact output for agents | changing what a tool returns |
| `src/products.ts`, `src/hints.ts` | Transport kinds; result hints | changing them |
| `src/about.ts` | Versions, data attribution: server instructions, attribution line in every result, startup line (one source) | changing what the server says about itself |
| `test/unit/` | Offline tests incl. golden outputs and the `tools/list` size budget | any code change |
| `test/fixtures/`, `test/helpers/` | Recorded MOTIS responses and golden outputs; MCP test client and fake backend | adding a tool or a golden case |
| `test/smoke/` | Live chained test against Transitous | verifying against the real backend (sparingly) |
| `scripts/` | Golden-output recorder; build version; link check; DB vs. Transitous comparison | changing outputs on purpose; adding links to docs; re-checking DB |
| `.github/` | CI, release, dependency review and link-check workflows, Dependabot | changing CI or releases |
| `docs/architecture.md` | How the server is built, stdout defence and dependency rules, errors, adding a tool | adding/changing a tool, touching `run()` or startup, adding a dependency |
| `docs/motis-api.md` | All MOTIS endpoints and parameters, marked used/unused | new tools or parameters |
| `docs/releases.md` | Build version, version rules, release steps | releasing; changes that may break agents or configs |
| `docs/backend-behaviour.md` | Verified backend facts: requests, IDs, limits, parsing rules, result hints | changing handlers, descriptions, hints, `motis.ts` or `compact.ts`; upgrading `motis-client` |
| `docs/testing.md` | Test suites, golden outputs, manual stdout check | writing tests; changing request handling or logging |
| `docs/data-sources.md` | Prior attempts (DB APIs), re-checks, related MCP servers, DB comparison | considering other backends, re-checking DB |
| `docs/coordinates-concept.md` | Proposal: journeys from and to coordinates (the next feature) | working on that feature |
| `docs/result-hints-concept.md` | Design record: what goes into tool descriptions vs. result hints | moving guidance between descriptions, hints or a skill |
| `docs/desktop-test.md` | Manual end-user test with Claude Desktop | before a release; after changing descriptions or hints |
| `BACKLOG.md` | Decisions and open tasks | planning work; before revisiting a decided question |
| `README-DEV.md` | Developer guide: setup, commands, tests, git workflow, docs map, conventions | before committing or merging; writing docs |
| `README.md`, `CONTRIBUTING.md`, `SECURITY.md` | User-facing docs only: usage, client setup, configuration, usage policy, limitations; how to contribute; vulnerability reporting | user-facing changes |

## Commands

```bash
npm run build     # tsc -> dist/index.js (must be run before the server can be launched)
npm start         # node dist/index.js (run after build)
npm run inspect   # npx @modelcontextprotocol/inspector node dist/index.js — interactive tool testing
npm test          # build + offline tests (test/unit) — no network, safe to run freely
npm run test:smoke # build + 17 live calls against the real Transitous backend (test/smoke)
npm run check:links # external links in the Markdown files (network; relative links are in npm test)
```

## Hard rules

1. **stdout carries only JSON-RPC.** Never use `console.log`; keep the `console.log = console.error` override in `src/index.ts` as a defence. Check new dependencies (and major upgrades) for stdout writes, including their error and debug paths; wrap or redirect them to stderr if needed. Breaking this silently disconnects the server. Details: `docs/architecture.md`.
2. **Every tool response goes through `src/compact.ts`, and every list is capped** (`results` with a maximum). Raw MOTIS output overflows agents' tool-output limits.
3. **Live calls are rationed.** `npm test` is offline and free to run. `npm run test:smoke` and ad-hoc live calls hit a volunteer-run, best-effort service (README > "Data source & usage policy"): use sparingly, never in loops or CI crons (our own rule).
4. **No credentials, local private paths, personal data or internal notes in repo files.** API keys (e.g. for DB APIs) stay outside the repo; the repository is public.
5. **Golden outputs guard the parsing.** If a tool output changes on purpose, regenerate `test/fixtures/golden/` (`node scripts/record-golden.mjs`) and review the diff; never regenerate just to make a test pass.
6. **Never hardcode or persist station or trip IDs** in code, tests or examples — they change (e.g. yearly feed renames).
7. **Keep in sync:** facts agents need live in the tool descriptions (`src/index.ts`) or result hints (`src/hints.ts`) *and* in `docs/backend-behaviour.md`; change both together. Tool definitions load in every session and `tools/list` has a size budget (a unit test): situational advice goes into hints, not descriptions.
8. **Before finishing:** `npm test` passes. Before upgrading `@motis-project/motis-client`, read `docs/backend-behaviour.md` > "MOTIS requests".

## Conventions

- **Git:** never commit directly to `main`; work on `feature/<name>` or `bugfix/<name>` branches and squash-merge them into `main`. Full workflow: `README-DEV.md` > Git workflow.
- Other conventions (Markdown style, where decisions/facts/user vs. developer docs go): `README-DEV.md` > Conventions.
