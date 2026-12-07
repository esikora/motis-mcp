# motis-mcp — developer guide

This file is for people working on motis-mcp. User-facing documentation (what it does, setup, connecting it to Claude, configuration, usage policy, limitations) is in [README.md](README.md). Guidance for AI coding agents is in [AGENTS.md](AGENTS.md) (Claude Code reads it through `CLAUDE.md`, which imports it).

## Development setup

Requires [Node.js](https://nodejs.org/en/download) 22+.

```bash
npm install
npm run build
```

Rebuild (`npm run build`) any time you change `src/`; the MCP host runs `dist/index.js` and does not build TypeScript for you.

## Commands

```bash
npm run build     # compile TypeScript -> dist/, then write the build version (dist/build-info.json)
npm start          # run the built server directly (for manual stdio testing)
npm run inspect    # open the MCP Inspector against the built server
npm run check:links # check the external links in the Markdown files (network; see below)
```

## Tests

```bash
npm test           # offline protocol tests - safe to run anytime, no network calls
npm run test:smoke # live tests against the real Transitous backend - see caution below
```

`npm test` covers the MCP wire contract: the initialize handshake, that all six tools are registered with the right required parameters and read-only annotations, that invalid input (out-of-range numbers, datetimes without offset, conflicting options) is rejected before any network call is made, that a hanging backend produces a timeout error (against a local dummy server), that the response compaction keeps the right fields, that times come out in each station's local time zone (including an end-to-end run against recorded real backend responses served by a local fake backend), and - critically - that stdout never carries anything but valid JSON-RPC (stdio transport requires this; a single stray `console.log` from anywhere in the dependency tree would corrupt the stream and disconnect the client).

`npm run test:smoke` runs one realistic trip-planning story against the live backend, chaining real IDs between calls the same way Claude does in conversation: resolve "Berlin Hbf" and "München Hauptbahnhof" via `find_stations`, look up Berlin Hbf with `get_stop` (time zone, products, lines), pull a live departures board, plan an actual journey between them, page to later journeys with the Deutschlandticket filter and minimum transfer times (10 minutes, and 30 minutes on Ingolstadt → Bremen, which has no direct train), plan via Leipzig and Nürnberg with stays and Berlin → Potsdam with bike and wheelchair options, then track the real trip that journey returned; it also checks that a London board comes back in UK time and the Berlin board in German time. Seventeen live calls, spaced apart. It is **not** part of `npm test`; run it manually, not in a tight loop or CI cron (see the usage policy in [README.md](README.md) > Data source & usage policy - this is a shared community service). A failure here can mean either a real regression or that the public transitous.org instance is temporarily down (it's volunteer-run, best-effort, no uptime guarantee).

Test internals and the manual stdout check are described in [docs/testing.md](docs/testing.md).

## Continuous integration

`.github/workflows/ci.yml` runs on every push (except to Dependabot's branches: their pull requests run it), on pull requests to `main`, weekly (Monday morning, to catch breakage from new dependency releases) and manually. Each run does `npm ci`, `npm test` (build + offline tests) and `npm audit --omit=dev --audit-level=high`. Matrix: Node 22 and 24 on Linux and Windows. A newer push to the same branch cancels the older run.

- The live smoke test is deliberately **not** part of CI (our own rule: transitous.org is a volunteer-run, best-effort service); run `npm run test:smoke` manually.
- Third-party actions are pinned to full commit SHAs (version in a comment); Dependabot updates them.
- `.github/dependabot.yml` opens weekly update PRs for npm packages and GitHub Actions, grouped (one PR for npm minor/patch, one for actions), only for releases at least 14 days old (supply-chain safety: compromised releases are usually found and pulled within that time; security updates for known vulnerabilities are not delayed). Major updates of `@types/node` are ignored on purpose: it stays at the lowest supported Node version (`engines`). Before merging an update of `@motis-project/motis-client`, check [docs/backend-behaviour.md](docs/backend-behaviour.md) > "MOTIS requests"; the golden tests catch output changes.
- `.github/workflows/dependency-review.yml` runs on pull requests to `main` (e.g. Dependabot's or a contributor's) and fails if the pull request adds or changes dependencies with known vulnerabilities of severity high or above, the same threshold as `npm audit` in CI. Local squash-merges into `main` don't go through a pull request, so for them `npm audit` in CI is the check.
- Code scanning (CodeQL default setup, JavaScript/TypeScript and Actions), secret scanning with push protection and private vulnerability reporting are enabled in the repository settings (since 2026-11-28).
- `.github/workflows/links.yml` checks the external links in the Markdown files weekly (Monday morning) and on demand (`npm run check:links` locally, `scripts/check-links.mjs`). It fails only on dead links (404/410, unknown host); sites that block automated requests (e.g. npmjs.com answers 403) or are briefly down show up as warnings in the log. API endpoints such as `api.transitous.org` are skipped. Relative links between the Markdown files are checked offline in `npm test` (`test/unit/links.test.js`).
- `.gitattributes` enforces LF line endings in the repo and in working copies on all OSes.
- `.github/workflows/release.yml` runs when a tag `vX.Y.Z` is pushed: it checks the tag against `package.json`, runs the offline tests and the audit, and creates a draft GitHub Release. Release steps and version rules: [docs/releases.md](docs/releases.md).

## Comparing with DB's realtime data (optional)

`scripts/compare-db-realtime.mjs` compares one station's realtime departures between DB's Timetables API and this server; it needs your own DB API credentials. Usage and credential handling: [docs/data-sources.md](docs/data-sources.md) > "Comparing realtime with the DB Timetables API (script)".

## Git workflow

- Never commit directly to `main`. Work on a branch per task, `feature/<short-name>` or `bugfix/<short-name>` (`release/<version>` for a version bump, see [docs/releases.md](docs/releases.md)).
- `npm test` must pass on the branch before merging.
- Squash the branch into a single commit on `main`: either GitHub "Squash and merge" on a pull request, or locally `git switch main && git merge --squash <branch> && git commit`. Delete the branch afterwards.
- Rulesets (repository settings, no bypass): `main` cannot be force-pushed or deleted, and `v*` tags cannot be moved or deleted (creating new ones is allowed). So history and published releases stay as they are; a pull request is not required, so the local squash-merge above works. Working on a branch is still a convention, not enforced.

## Documentation map

| File | Content |
|---|---|
| [docs/architecture.md](docs/architecture.md) | How the server is built, the stdout defence, error handling, how to add a tool |
| [docs/motis-api.md](docs/motis-api.md) | Overview of all MOTIS endpoints and their parameters, and which ones motis-mcp uses |
| [docs/backend-behaviour.md](docs/backend-behaviour.md) | Verified backend facts: station/trip IDs, board/journey limits, client quirks |
| [docs/testing.md](docs/testing.md) | Test suites in detail, manual stdout check |
| [docs/desktop-test.md](docs/desktop-test.md) | Manual end-user test with Claude Desktop: setup from the README, prompts with checks, record |
| [docs/releases.md](docs/releases.md) | Build version, version rules (what is breaking), making a release, distribution |
| [docs/data-sources.md](docs/data-sources.md) | Why MOTIS/Transitous: prior attempts with DB APIs, dated re-checks, related MCP servers, the DB comparison script |
| [docs/coordinates-concept.md](docs/coordinates-concept.md) | Proposal: journey planning from and to coordinates (Geocaching trips): approach, live checks, open questions |
| [docs/result-hints-concept.md](docs/result-hints-concept.md) | Design record (implemented 2026-11-26): shorter tool definitions, situational hints in results |
| [BACKLOG.md](BACKLOG.md) | Decisions and open tasks (completed work: release notes) |
| [CONTRIBUTING.md](CONTRIBUTING.md) | How to contribute: issue first, then fork, branch and pull request; what does not belong here |
| [SECURITY.md](SECURITY.md) | Supported versions, private vulnerability reporting, scope, security model |
| [AGENTS.md](AGENTS.md) | Short always-loaded guidance for AI coding agents (repo map, hard rules); `CLAUDE.md` only imports it |

## Conventions

- Markdown files: one line per paragraph or list item, no hard line wraps.
- Decisions and open tasks go into `BACKLOG.md`; dated, verified facts go into the matching `docs/` file with a "Last verified" date.
- No credentials or local private paths in repo files; API keys stay outside the repo.
- User-facing content goes into `README.md`, developer-facing content into this file or `docs/`.
- Claims about third parties (their policies, requirements, licences, products) cite the source with a link and a check date, so they can be re-checked. Our own rules and recommendations are worded as ours, not attributed to others.
