// What the server reports about itself (src/about.ts): startup line and server instructions are
// built from the same versions, backend and attribution.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  OSM_COPYRIGHT,
  TRANSITOUS_SOURCES,
  ATTRIBUTION_KEY,
  attributionHint,
  attribution,
  isTransitous,
  serverInstructions,
  startupLine,
} from '../../dist/about.js';

const about = { version: '0.1.0+g1a2b3c4', motisClientVersion: '2.11.4', baseUrl: 'https://api.transitous.org' };

test('the public Transitous instance gets the Transitous and OpenStreetMap attribution', () => {
  assert.equal(isTransitous('https://api.transitous.org'), true);
  assert.equal(isTransitous('https://transitous.org'), true);
  assert.equal(isTransitous('https://motis.example.org'), false);
  assert.equal(isTransitous('https://transitous.org.example.org'), false, 'no suffix tricks');
  assert.equal(isTransitous('not a url'), false);
  const text = attribution(about.baseUrl);
  assert.match(text, /^Transitous \(/);
  assert.ok(text.includes(TRANSITOUS_SOURCES) && text.includes(OSM_COPYRIGHT));
  assert.ok(text.includes('OpenStreetMap (https://www.openstreetmap.org/copyright)'));
});

test('the attribution comes plain (log) or as Markdown links (for the model), same content', () => {
  assert.equal(
    attribution(about.baseUrl),
    'Transitous (https://transitous.org/sources/) and OpenStreetMap (https://www.openstreetmap.org/copyright)',
  );
  assert.equal(
    attribution(about.baseUrl, 'markdown'),
    '[Transitous](https://transitous.org/sources/) and [OpenStreetMap](https://www.openstreetmap.org/copyright)',
  );
  assert.equal(
    attribution('https://motis.example.org', 'markdown'),
    'the MOTIS instance at https://motis.example.org and [OpenStreetMap](https://www.openstreetmap.org/copyright)',
  );
});

test('another MOTIS instance is named as the source, still with the OpenStreetMap attribution', () => {
  // Exact comparison (an `includes` check on a URL reads like a host check to code scanners).
  assert.equal(
    attribution('https://motis.example.org'),
    `the MOTIS instance at https://motis.example.org and OpenStreetMap (${OSM_COPYRIGHT})`,
  );
  assert.ok(!attribution('https://motis.example.org').includes(TRANSITOUS_SOURCES));
});

test('the attribution hint is a keyed line of data: sources with links, no versions, no command', () => {
  const hint = attributionHint(about);
  assert.equal(hint, `${ATTRIBUTION_KEY} ${attribution(about.baseUrl, 'markdown')}`);
  assert.equal(hint, 'attribution: [Transitous](https://transitous.org/sources/) and [OpenStreetMap](https://www.openstreetmap.org/copyright)');
  assert.ok(!hint.includes(about.version) && !hint.includes('motis-client'), 'no versions');
  assert.doesNotMatch(hint, /\b(tell|you must|always)\b/i, 'data, not a command');
});

test('startup line and server instructions carry the same versions and attribution', () => {
  const line = startupLine(about, 20000);
  const instructions = serverInstructions(about);
  assert.match(line, /^motis-mcp 0\.1\.0\+g1a2b3c4 running \(motis-client 2\.11\.4, backend: https:\/\/api\.transitous\.org, timeout: 20000ms\)\. Data: /);
  for (const text of [line, instructions]) {
    assert.ok(text.includes(about.version), 'server version');
    assert.ok(text.includes(`motis-client ${about.motisClientVersion}`), 'client version');
  }
  assert.ok(line.includes(attribution(about.baseUrl)), 'plain attribution in the log');
  assert.ok(instructions.includes(attribution(about.baseUrl, 'markdown')), 'Markdown links for the model');
  assert.match(instructions, /Once per session/);
});
