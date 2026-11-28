# Security policy

## Supported versions

Only the latest release gets security fixes, as a new patch release (see [docs/releases.md](docs/releases.md) for the version rules). If you run a build of `main` or an older release, update to the latest release first and check whether the problem still occurs.

## Reporting a vulnerability

Please report vulnerabilities **privately** through GitHub: on the repository's **Security** tab, choose **Report a vulnerability** ([private vulnerability reporting](https://docs.github.com/en/code-security/security-advisories/guidance-on-reporting-and-writing-information-about-vulnerabilities/privately-reporting-a-security-vulnerability)). Do not open a public issue, pull request or discussion for it.

Helpful details: the motis-mcp version (the startup line in your MCP client's log, or `dist/build-info.json`), Node.js version and OS, the MCP client, steps or the tool call that reproduce it, and what an attacker gains.

This is a single-maintainer hobby project, so handling is best effort: you can expect an acknowledgement within about two weeks. If the report is confirmed, the fix is released first; then the vulnerability is disclosed in the release notes and as a [GitHub security advisory](https://docs.github.com/en/code-security/security-advisories/working-with-repository-security-advisories/about-repository-security-advisories) of this repository, crediting you unless you prefer otherwise.

## Scope

In scope: the code in this repository and how it uses its dependencies, for example:

- Tool input that makes the server send requests anywhere other than the configured `MOTIS_BASE_URL`, or with parameters it should not send.
- Tool results or requests that leak local data (environment variables, files, paths) from the machine the server runs on.
- Input or backend responses that crash the server, hang it, or put non-JSON-RPC output on stdout (which disconnects the client).
- Vulnerabilities in the **direct** dependencies (`dependencies` in `package.json`) that are reachable from the server, and weaknesses in the build and release workflows (`.github/`).

Out of scope (please report these upstream):

- Transitive dependencies (dependencies of dependencies): report them to their own project. motis-mcp picks up their fixes by updating or, if necessary, replacing the direct dependency (Dependabot checks weekly).
- The routing engine and its API: [MOTIS](https://github.com/motis-project/motis).
- The public instance and its availability: [Transitous](https://transitous.org).
- The data itself: stations, timetables, realtime information, disruption texts, coverage and routing results come from MOTIS, Transitous and the transport operators' feeds; motis-mcp only passes them on. Wrong or missing data is neither a vulnerability nor a motis-mcp bug, and motis-mcp cannot correct it: please do not report it here (no security reports, no regular issues). The data comes from the operators' published feeds, collected by [Transitous](https://transitous.org/doc/). Only if motis-mcp shows the data differently from what the backend returns is it a motis-mcp bug, for a regular issue.
- How an MCP client or AI model handles tool results, and attacks that need control of the local machine or of the server's configuration (e.g. pointing `MOTIS_BASE_URL` at a malicious server yourself).

## Security model

- **Local, stdio only:** the server runs as a child process of your MCP client and talks to it over stdin/stdout. It opens no network port.
- **Outbound requests** go only to `MOTIS_BASE_URL` (default `https://api.transitous.org`), carrying the tool parameters and a User-Agent with the server version (see README > "Data source & usage policy").
- **Read-only:** all tools only query timetable data. The server needs no credentials, stores nothing and writes no files.
- **Backend text is untrusted data:** station names, line names and disruption texts come from public transport feeds and are passed on to the AI model as data. Like any web content, such text could try to instruct the model (prompt injection). The server does not filter it; MCP clients should treat tool results as untrusted.
