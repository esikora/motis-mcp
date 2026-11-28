// What this server reports about itself: versions, backend and data attribution.
//
// Single source for the startup line on stderr, the MCP server instructions (sent to the client
// on connect), the attribution line in every tool result and the server info version, so they
// cannot drift apart. The attribution follows the Transitous usage policy (README > "Data
// source & usage policy", "Third-party data attribution"). Pure functions apart from
// readVersions(); unit-tested in test/unit/about.test.js.

import { createRequire } from 'node:module';

export type About = {
  /** Build version from dist/build-info.json (docs/releases.md > "Build version"). */
  version: string;
  /** Installed @motis-project/motis-client version, or "unknown". */
  motisClientVersion: string;
  /** MOTIS instance the server calls. */
  baseUrl: string;
};

export const TRANSITOUS_SOURCES = 'https://transitous.org/sources/';
export const OSM_COPYRIGHT = 'https://www.openstreetmap.org/copyright';

const require = createRequire(import.meta.url);

/** The build version and the installed MOTIS client version, read at runtime. */
export function readVersions(): Pick<About, 'version' | 'motisClientVersion'> {
  let version: string;
  try {
    version = (require('./build-info.json') as { version: string }).version;
  } catch {
    // A bare `tsc` without scripts/build-info.mjs: fall back to package.json.
    version = (require('../package.json') as { version: string }).version;
  }
  let motisClientVersion = 'unknown';
  try {
    // The package has no `exports` map, so its package.json can be required.
    motisClientVersion = (require('@motis-project/motis-client/package.json') as { version: string }).version;
  } catch {
    // keep "unknown"
  }
  return { version, motisClientVersion };
}

/** Whether the base URL is the public Transitous instance (its policy requires the attribution). */
export function isTransitous(baseUrl: string): boolean {
  try {
    const host = new URL(baseUrl).hostname;
    return host === 'transitous.org' || host.endsWith('.transitous.org');
  } catch {
    return false;
  }
}

/**
 * Where the data comes from, with the links its sources require. Two renderings of the same
 * content: `plain` (name and URL, for the log) and `markdown` (the name is the link, for what the
 * model reads: a Markdown link travels as one unit, while a URL in parentheses was dropped in
 * the desktop test, and clients render it as a clickable name).
 */
export function attribution(baseUrl: string, format: 'plain' | 'markdown' = 'plain'): string {
  const link = (text: string, url: string) => (format === 'markdown' ? `[${text}](${url})` : `${text} (${url})`);
  const osm = link('OpenStreetMap', OSM_COPYRIGHT);
  return isTransitous(baseUrl)
    ? `${link('Transitous', TRANSITOUS_SOURCES)} and ${osm}`
    : `the MOTIS instance at ${baseUrl} and ${osm}`;
}

/** The line written to stderr at startup (MCP clients usually copy it into their server log). */
export function startupLine(about: About, timeoutMs: number): string {
  return (
    `motis-mcp ${about.version} running (motis-client ${about.motisClientVersion}, ` +
    `backend: ${about.baseUrl}, timeout: ${timeoutMs}ms). Data: ${attribution(about.baseUrl)}`
  );
}

/** Key of the attribution hint, so tests can find (and golden outputs leave out) that one line. */
export const ATTRIBUTION_KEY = 'attribution:';

/**
 * The last line of every tool result's hints: `attribution: <sources with links>`. In the
 * results because not every client passes the server instructions on (Claude Desktop doesn't),
 * and per result because a server process can outlive conversations. Structured data, not a
 * command (models rightly treat commands in tool output with suspicion); that crediting it
 * once per conversation is enough is said in the tool descriptions (RESULT_NOTE). No versions:
 * in the desktop test the model passed on the attribution but not the versions, which stay in
 * the startup line, the server info and the instructions.
 */
export function attributionHint(about: About): string {
  return `${ATTRIBUTION_KEY} ${attribution(about.baseUrl, 'markdown')}`;
}

/** MCP server instructions: once per session, tell the user the versions and the data source. */
export function serverInstructions(about: About): string {
  return (
    `motis-mcp ${about.version} (motis-client ${about.motisClientVersion}) provides public ` +
    `transport data from ${attribution(about.baseUrl, 'markdown')}. Once per session, the first time you ` +
    'present results from these tools, tell the user in one short line which versions answered ' +
    '(motis-mcp and motis-client, as above) and where the data comes from, with the links above.'
  );
}
