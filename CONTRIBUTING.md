# Contributing

Thanks for your interest in motis-mcp. It is a single-maintainer hobby project, so please talk first, code second.

## How to contribute

1. **Open an issue** describing the bug or the idea. Please check existing issues and the decisions in [BACKLOG.md](BACKLOG.md) first: some questions are already decided, with reasons.
2. **Wait for agreement** in the issue on whether and how to do it. Pull requests without a prior issue may be closed.
3. **Fork, branch, pull request:** work on a branch in your fork (`feature/<name>` or `bugfix/<name>`) and open a pull request against `main` that references the issue. Pull requests are squash-merged.

## Before you open a pull request

- Follow [README-DEV.md](README-DEV.md): setup, tests, conventions. If you use an AI coding agent, it gets the project rules from [AGENTS.md](AGENTS.md).
- `npm test` passes (offline, run it as often as you like).
- Live calls go to transitous.org, a volunteer-run service: run `npm run test:smoke` only when needed, never in loops (README > "Data source & usage policy").
- If a tool's output changes on purpose, regenerate the golden outputs and include the reviewed diff ([docs/testing.md](docs/testing.md)).

## Not here

- **Wrong or missing data** (stations, times, delays, disruptions, coverage) comes from the operators' feeds via Transitous and cannot be fixed in motis-mcp: please do not open issues for it.
- **Security vulnerabilities:** report them privately, see [SECURITY.md](SECURITY.md).

Contributions are accepted under the repository's [MIT license](LICENSE).
