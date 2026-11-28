# Releases and versions

Decided 2026-11-27. Read this before making a release, or when a change might break agents or configurations (version rules below).

## Build version

Every build identifies itself. `npm run build` runs `tsc` and then `scripts/build-info.mjs`, which writes `dist/build-info.json` (`version`, `commit`). The server reports that version in the MCP server info (`initialize`), in the User-Agent sent to Transitous (`motis-mcp/<version> (+<repo URL>)`), in its startup line on stderr, together with the installed `@motis-project/motis-client` version and the data attribution (`motis-mcp <version> running (motis-client <version>, backend: …, timeout: …). Data: …`), which MCP clients usually copy into their server log, and in the server instructions, which ask the agent to tell the user the versions and the data source once per session (not every client passes them on; the data attribution, without versions, is also the last hint of every tool result). All of these come from `src/about.ts`.

| Build | Reported version |
|---|---|
| HEAD is the tag `v<package.json version>`, no changes to tracked files | `0.2.0` |
| commits after that tag | `0.2.0+3.g1a2b3c4` (3 commits after `v0.2.0`, at commit `1a2b3c4`) |
| no tag `v<package.json version>` yet (release branch, or before the first release) | `0.2.0+g1a2b3c4` |
| uncommitted changes to tracked files | `….dirty` appended |
| no git available (e.g. built from a source archive) | `0.2.0` |

The part after `+` is semver build metadata: it identifies the build and does not count for version order. `package.json` stays at the last released version between releases, so a development build reads as "the last release plus commits". After a bare `tsc` (no `build-info.json`), the server falls back to the `package.json` version.

## Version rules

The public interface is what agents and configurations rely on: tool names, parameter names, types and accepted values, output field names and their meaning, environment variables, and the minimum Node.js version.

- **Major:** a breaking change to that interface: a tool or parameter removed or renamed, a parameter made required, accepted values narrowed, an output field removed, renamed or changed in meaning, an environment variable removed, the minimum Node.js version raised.
- **Minor:** new tools, new optional parameters, new output fields, new hints, changed defaults that keep results valid (e.g. a different default `results`).
- **Patch:** fixes, wording of descriptions and hints, dependency updates, docs.
- While the version is `0.x`, breaking changes bump the minor version and everything else the patch version. `1.0.0` follows once the tool interface is considered stable.
- Changes in the data (feeds, Transitous) are not versioned; they are outside this server.

## Making a release

1. On a branch `release/<version>`: `npm version <version> --no-git-tag-version` (updates `package.json` and `package-lock.json`), `npm test`, and once `npm run test:smoke` (live, so only once). If tools, descriptions, hints or the README setup changed: the manual test in docs/desktop-test.md. Update the version in README > "Setup steps" (`git clone --branch v<version>`). Squash-merge into `main` as `release: v<version>` and push.
2. Tag the merge commit on `main` and push the tag: `git tag -a v<version> -m "v<version>"` and `git push origin v<version>`.
3. `.github/workflows/release.yml` checks that the tag and `package.json` agree, runs `npm test` and `npm audit`, checks that the build reports exactly the tagged version, and creates a **draft** GitHub Release listing the commit titles since the previous tag.
4. Edit the draft on GitHub: group the changes (added, changed, fixed), mark breaking changes and what users must change, then publish it.

Releases are made only from `main`. Never rewrite `main`'s history after a release: rewriting orphans the tags.

## Distribution

GitHub Releases only: users clone or download the source of a release and build it (README > setup). Publishing on npm (`npx motis-mcp`) is not planned; it would simplify the client setup but brings obligations (account security, immutable versions, more load on Transitous under our User-Agent). Reconsider after going public; the name `motis-mcp` was free on npm on 2026-11-27.
