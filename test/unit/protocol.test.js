// Offline protocol tests: no network calls happen here, so these are safe to run
// as often as you like without touching the Transitous backend. They cover the MCP wire
// contract (handshake, tool listing, input validation) and the hard requirement
// that stdout only ever carries JSON-RPC.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { McpTestClient } from '../helpers/mcp-client.js';

const serverEntry = fileURLToPath(new URL('../../dist/index.js', import.meta.url));

const EXPECTED_TOOLS = {
  find_stations: ['query'],
  get_stop: ['id'],
  get_departures: ['stopId'],
  get_arrivals: ['stopId'],
  plan_journey: ['from', 'to'],
  get_trip: ['tripId'],
};

let client;
let init; // the initialize result of the shared client

before(async () => {
  client = new McpTestClient();
  init = await client.initialize();
});

after(async () => {
  await client.close();
});

test('initialize handshake reports server identity', async () => {
  const client2 = new McpTestClient();
  try {
    const res = await client2.initialize();
    assert.equal(res.result.serverInfo.name, 'motis-mcp');
  } finally {
    await client2.close();
  }
});

test('tools/list exposes exactly the expected tools with required params', async () => {
  const res = await client.listTools();
  const tools = res.result.tools;
  const names = tools.map((t) => t.name).sort();
  assert.deepEqual(names, Object.keys(EXPECTED_TOOLS).sort());

  for (const tool of tools) {
    const expectedRequired = EXPECTED_TOOLS[tool.name];
    assert.deepEqual(
      [...(tool.inputSchema.required ?? [])].sort(),
      [...expectedRequired].sort(),
      `unexpected required params for ${tool.name}`,
    );
  }
});

test('calling a tool with a missing required param fails validation without hitting the network', async () => {
  const res = await client.callTool('find_stations', {});
  assert.equal(res.result.isError, true);
  assert.match(res.result.content[0].text, /Input validation error/);
});

test('calling a tool with the wrong param type fails validation', async () => {
  const res = await client.callTool('get_departures', { stopId: '8011160', duration: 'soon' });
  assert.equal(res.result.isError, true);
  assert.match(res.result.content[0].text, /Input validation error/);
});

test('server info, instructions and startup line report the same versions and attribution', async () => {
  const { createRequire } = await import('node:module');
  const require = createRequire(import.meta.url);
  const server = require('../../dist/build-info.json').version;
  const motisClient = require('@motis-project/motis-client/package.json').version;
  const { attribution } = await import('../../dist/about.js');
  const data = attribution('https://api.transitous.org'); // the default backend, plain (log)
  const dataMd = attribution('https://api.transitous.org', 'markdown'); // for the model

  assert.equal(init.result.serverInfo.version, server);
  const { instructions } = init.result;
  assert.ok(instructions?.includes(`motis-mcp ${server} (motis-client ${motisClient})`), instructions);
  assert.ok(instructions.includes(dataMd), 'attribution (Markdown links) in the instructions');
  assert.match(instructions, /Once per session/);

  const stderr = client.stderr();
  assert.ok(stderr.includes(`motis-mcp ${server} running (motis-client ${motisClient}, backend: `), stderr);
  assert.ok(stderr.includes(`Data: ${data}`), 'attribution in the startup line');
});

test('stdout never carries anything but valid JSON-RPC lines', async () => {
  assert.ok(client.stdoutLines.length > 0, 'expected at least one stdout line so far');
  for (const line of client.stdoutLines) {
    assert.doesNotThrow(() => JSON.parse(line), `non-JSON line on stdout: ${line}`);
  }
});

// Every MCP client loads all tool definitions in every session, so their size is a cost for
// every user. Situational advice belongs in result hints (src/hints.ts), not here. Raise the
// limit deliberately, not to make a new option fit.
// 2026-11-27: 10,500 → 11,000 for the get_stop lines (agreed with the maintainer).
// 2026-11-28: 11,000 → 11,500 for the result note in every tool, which announces the hints
// block, incl. the attribution line (agreed with the maintainer; about 420 characters).
const TOOLS_LIST_BUDGET = 11_500;

test('every tool description announces the result format, incl. the hints block', async () => {
  const { tools } = (await client.listTools()).result;
  for (const tool of tools) {
    assert.ok(tool.description.includes('Results: JSON, then "Hints:"'), tool.name);
  }
});

test(`tools/list stays within its size budget (${TOOLS_LIST_BUDGET} characters)`, async () => {
  const { tools } = (await client.listTools()).result;
  const size = JSON.stringify(tools).length;
  assert.ok(size <= TOOLS_LIST_BUDGET, `tools/list is ${size} characters`);
});

test('every tool is annotated as a read-only, open-world lookup', async () => {
  const res = await client.listTools();
  for (const tool of res.result.tools) {
    assert.equal(tool.annotations?.readOnlyHint, true, `${tool.name} readOnlyHint`);
    assert.equal(tool.annotations?.openWorldHint, true, `${tool.name} openWorldHint`);
  }
});

test('out-of-range numeric params are rejected', async () => {
  for (const [name, args] of [
    ['find_stations', { query: 'x', results: 0 }],
    ['get_departures', { stopId: 'x', duration: 1.5 }],
    ['get_arrivals', { stopId: 'x', results: 1000 }],
  ]) {
    const res = await client.callTool(name, args);
    assert.equal(res.result.isError, true, `${name} ${JSON.stringify(args)}`);
    assert.match(res.result.content[0].text, /Input validation error/);
  }
});

test('datetimes without an explicit UTC offset are rejected', async () => {
  const res = await client.callTool('get_departures', { stopId: 'x', when: '2026-11-14T08:00' });
  assert.equal(res.result.isError, true);
  assert.match(res.result.content[0].text, /explicit UTC offset/);
});

test('plan_journey rejects departure and arrival together without hitting the network', async () => {
  const res = await client.callTool('plan_journey', {
    from: 'a',
    to: 'b',
    departure: '2026-11-14T08:00+01:00',
    arrival: '2026-11-14T12:00+01:00',
  });
  assert.equal(res.result.isError, true);
  assert.match(res.result.content[0].text, /at most one of/);

  const cursor = await client.callTool('plan_journey', {
    from: 'a',
    to: 'b',
    departure: '2026-11-14T08:00+01:00',
    laterThan: 'LATER|1795167120',
  });
  assert.equal(cursor.result.isError, true);
  assert.match(cursor.result.content[0].text, /at most one of/);
});

test('plan_journey rejects viaMinimumStay without via without hitting the network', async () => {
  const res = await client.callTool('plan_journey', { from: 'a', to: 'b', viaMinimumStay: 30 });
  assert.equal(res.result.isError, true);
  assert.match(res.result.content[0].text, /requires `via`/);

  const mismatch = await client.callTool('plan_journey', { from: 'a', to: 'b', via: ['c', 'd'], viaMinimumStay: [10, 20, 30] });
  assert.equal(mismatch.result.isError, true);
  const mismatch2 = await client.callTool('plan_journey', { from: 'a', to: 'b', via: 'c', viaMinimumStay: [10, 20] });
  assert.equal(mismatch2.result.isError, true);
  assert.match(mismatch2.result.content[0].text, /one value per `via` stop/);
});

test('unknown product ids and out-of-range transfer options are rejected', async () => {
  for (const args of [
    { from: 'a', to: 'b', via: 'c', viaMinimumStay: -5 },
    { from: 'a', to: 'b', via: ['c', 'd', 'e'] },
    { from: 'a', to: 'b', via: [] },
    { from: 'a', to: 'b', bike: 'yes' },
    { from: 'a', to: 'b', products: ['regional', 'spaceship'] },
    { from: 'a', to: 'b', products: [] },
    { from: 'a', to: 'b', maxTransfers: -1 },
    { from: 'a', to: 'b', minTransferTime: 120 },
  ]) {
    const res = await client.callTool('plan_journey', args);
    assert.equal(res.result.isError, true, JSON.stringify(args));
    assert.match(res.result.content[0].text, /Input validation error/);
  }
});

test('a hanging backend yields a timeout error instead of a hung tool call', async () => {
  // Local server that accepts connections but never responds - no external network.
  const sockets = new Set();
  const hang = http.createServer(() => {});
  hang.on('connection', (s) => sockets.add(s));
  await new Promise((resolve) => hang.listen(0, '127.0.0.1', resolve));
  const c = new McpTestClient({
    MOTIS_BASE_URL: `http://127.0.0.1:${hang.address().port}`,
    MOTIS_TIMEOUT_MS: '1000',
  });
  try {
    await c.initialize();
    const res = await c.callTool('find_stations', { query: 'Berlin' });
    assert.equal(res.result.isError, true);
    assert.match(res.result.content[0].text, /did not respond within 1s/);
  } finally {
    await c.close();
    for (const s of sockets) s.destroy();
    await new Promise((resolve) => hang.close(resolve));
  }
});

test('backend HTTP errors surface the error body, not "[object Object]"', async () => {
  // Local server answering every request with a MOTIS-style JSON error - no external network.
  const fail = http.createServer((req, res) => {
    res.writeHead(400, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'unknown feed id ""' }));
  });
  await new Promise((resolve) => fail.listen(0, '127.0.0.1', resolve));
  const c = new McpTestClient({
    MOTIS_BASE_URL: `http://127.0.0.1:${fail.address().port}`,
  });
  try {
    await c.initialize();
    const res = await c.callTool('get_departures', { stopId: 'x' });
    assert.equal(res.result.isError, true);
    assert.match(res.result.content[0].text, /unknown feed id/);
    for (const line of c.stdoutLines) assert.doesNotThrow(() => JSON.parse(line), `non-JSON stdout: ${line}`);
  } finally {
    await c.close();
    await new Promise((resolve) => fail.close(resolve));
  }
});

test('backend requests: station search is stops-only, journeys default to 5', async () => {
  // Local server recording request URLs - no external network.
  const urls = [];
  const rec = http.createServer((req, res) => {
    urls.push(req.url);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(req.url.includes('geocode') ? '[]' : JSON.stringify({ itineraries: [], direct: [] }));
  });
  await new Promise((resolve) => rec.listen(0, '127.0.0.1', resolve));
  const c = new McpTestClient({
    MOTIS_BASE_URL: `http://127.0.0.1:${rec.address().port}`,
  });
  try {
    await c.initialize();
    await c.callTool('find_stations', { query: 'Wiesenburg' });
    await c.callTool('plan_journey', { from: 'a_1', to: 'b_2' });
    const geocode = urls.find((u) => u.includes('geocode'));
    const plan = urls.find((u) => u.includes('plan'));
    // Without type=STOP the geocoder also returns OSM addresses/POIs whose ids no tool accepts.
    assert.match(geocode ?? '', /[?&]type=STOP\b/, `geocode request: ${geocode}`);
    assert.match(plan ?? '', /[?&]numItineraries=5\b/, `plan request: ${plan}`);
    // No filters set: all modes, no transfer limits.
    assert.match(plan, /[?&]transitModes=TRANSIT\b/, plan);
    assert.doesNotMatch(plan, /maxTransfers|minTransferTime|pageCursor|via|requireBikeTransport=true/, plan);
    assert.match(plan, /[?&]pedestrianProfile=FOOT\b/, plan);

    urls.length = 0;
    await c.callTool('plan_journey', {
      from: 'a_1',
      to: 'b_2',
      laterThan: 'LATER|1795167120',
      products: ['regional', 'suburban', 'bus'],
      maxTransfers: 0,
      minTransferTime: 10,
    });
    const q = new URL(urls.find((u) => u.includes('plan')), 'http://x').searchParams;
    assert.equal(q.get('pageCursor'), 'LATER|1795167120');
    assert.equal(q.get('maxTransfers'), '0');
    assert.equal(q.get('minTransferTime'), '10');
    assert.deepEqual(q.get('transitModes').split(',').sort(), ['BUS', 'OTHER', 'REGIONAL_FAST_RAIL', 'REGIONAL_RAIL', 'SUBURBAN']);

    urls.length = 0;
    await c.callTool('plan_journey', { from: 'a_1', to: 'b_2', minTransferTime: 30 });
    const q30 = new URL(urls.find((u) => u.includes('plan')), 'http://x').searchParams;
    assert.equal(q30.get('minTransferTime'), '30');

    urls.length = 0;
    await c.callTool('plan_journey', { from: 'a_1', to: 'b_2', via: 'c_3', viaMinimumStay: 45, bike: true, wheelchair: true });
    const qv = new URL(urls.find((u) => u.includes('plan')), 'http://x').searchParams;
    assert.equal(qv.get('via'), 'c_3');
    assert.equal(qv.get('viaMinimumStay'), '45');
    assert.equal(qv.get('requireBikeTransport'), 'true');
    assert.equal(qv.get('pedestrianProfile'), 'WHEELCHAIR');

    urls.length = 0;
    await c.callTool('plan_journey', { from: 'a_1', to: 'b_2', via: 'c_3' });
    const qv0 = new URL(urls.find((u) => u.includes('plan')), 'http://x').searchParams;
    assert.equal(qv0.get('via'), 'c_3');
    assert.equal(qv0.get('viaMinimumStay'), null, 'MOTIS default (0) when no stay is given');

    urls.length = 0;
    await c.callTool('plan_journey', { from: 'a_1', to: 'b_2', via: ['c_3', 'd_4'], viaMinimumStay: [0, 30] });
    const qv2 = new URL(urls.find((u) => u.includes('plan')), 'http://x').searchParams;
    assert.equal(qv2.get('via'), 'c_3,d_4', 'one comma-separated value, as MOTIS takes it');
    assert.equal(qv2.get('viaMinimumStay'), '0,30');

    urls.length = 0;
    await c.callTool('plan_journey', { from: 'a_1', to: 'b_2', via: ['c_3', 'd_4'], viaMinimumStay: 20 });
    const qv3 = new URL(urls.find((u) => u.includes('plan')), 'http://x').searchParams;
    assert.equal(qv3.get('viaMinimumStay'), '20,20', 'a single stay applies to every via stop');

    urls.length = 0;
    await c.callTool('get_departures', { stopId: 'a_1', products: ['coach'] });
    const board = new URL(urls.find((u) => u.includes('stoptimes')), 'http://x').searchParams;
    assert.equal(board.get('mode'), 'COACH');

    // Result hints come as a second text block; the JSON block keeps its shape.
    const bikeless = await c.callTool('plan_journey', { from: 'a_1', to: 'b_2', bike: true });
    assert.deepEqual(JSON.parse(bikeless.result.content[0].text), {}, 'no journeys');
    assert.match(bikeless.result.content[1]?.text ?? '', /^Hints:\n- No journeys with confirmed bike carriage/);
    const noStops = await c.callTool('find_stations', { query: 'Xyzzy' });
    assert.deepEqual(JSON.parse(noStops.result.content[0].text), []);
    assert.match(noStops.result.content[1]?.text ?? '', /No stops found/);
  } finally {
    await c.close();
    await new Promise((resolve) => rec.close(resolve));
  }
});

test('station-local times end to end: real MOTIS responses served by a local fake backend', async () => {
  // Fixtures are trimmed real Transitous responses (London St Pancras board, London -> Paris
  // journey); the raw MOTIS API sends UTC times plus each stop's IANA `tz`.
  const fixture = (name) => readFileSync(fileURLToPath(new URL(`../fixtures/motis/${name}`, import.meta.url)), 'utf8');
  const stoptimes = fixture('stoptimes-london-st-pancras.json');
  const plan = fixture('plan-london-paris.json');
  let planBody = plan;
  // A station outside German time, as a loose geocoder match (test data, not a real id).
  const geocode = JSON.stringify([
    { type: 'STOP', id: 'test_wien', name: 'Wien Hauptbahnhof', lat: 48.185, lon: 16.376, tz: 'Europe/Vienna', modes: ['REGIONAL_RAIL'] },
  ]);
  const fake = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(
      req.url.includes('/stoptimes') ? stoptimes
        : req.url.includes('/plan') ? planBody
          : req.url.includes('/geocode') ? geocode
            : '[]',
    );
  });
  await new Promise((resolve) => fake.listen(0, '127.0.0.1', resolve));
  const c = new McpTestClient({ MOTIS_BASE_URL: `http://127.0.0.1:${fake.address().port}` });
  try {
    await c.initialize();
    const board = await c.callTool('get_departures', { stopId: 'gb_x', results: 3 }, { timeoutMs: 30000 });
    assert.equal(board.result.isError, undefined, board.result.content[0].text);
    const deps = JSON.parse(board.result.content[0].text).departures;
    assert.equal(deps.length, 3);
    for (const d of deps) {
      assert.equal(d.stop.tz, 'Europe/London');
      assert.equal(d.when, '2026-11-20T09:00:00+00:00'); // 09:00Z, London (GMT) - not 10:00+01:00 Berlin
    }

    const journeys = await c.callTool('plan_journey', { from: 'gb_x', to: 'fr_y' }, { timeoutMs: 30000 });
    assert.equal(journeys.result.isError, undefined, journeys.result.content[0].text);
    const planned = JSON.parse(journeys.result.content[0].text);
    // MOTIS page cursors are passed through for laterThan/earlierThan.
    assert.deepEqual([planned.earlierRef, planned.laterRef], ['EARLIER|1795165200', 'LATER|1795167120']);
    const [leg] = planned.journeys[0].legs;
    assert.equal(leg.line?.name, 'EST 9116');
    assert.deepEqual([leg.origin.tz, leg.destination.tz], ['Europe/London', 'Europe/Paris']);
    assert.equal(leg.departure, '2026-11-20T09:01:00+00:00'); // London local
    assert.equal(leg.arrival, '2026-11-20T11:23:00+01:00'); // Lille local (CET)
    // The recorded Eurostar legs say bikesAllowed=false / NOT_ACCESSIBLE: not confirmed -> omitted.
    assert.equal(leg.bikesAllowed, undefined);
    assert.equal(leg.wheelchairAccessible, undefined);

    // The leg parser wrapper passes confirmed flags through (same response, flags set).
    planBody = plan.replace(/"bikesAllowed":\s*false/g, '"bikesAllowed": true')
      .replace(/"wheelchairAccessible":\s*"NOT_ACCESSIBLE"/g, '"wheelchairAccessible": "ACCESSIBLE"');
    assert.notEqual(planBody, plan, 'fixture must contain the flags to flip');
    const flagged = await c.callTool('plan_journey', { from: 'gb_x', to: 'fr_y', bike: true }, { timeoutMs: 30000 });
    const [flaggedLeg] = JSON.parse(flagged.result.content[0].text).journeys[0].legs;
    assert.equal(flaggedLeg.bikesAllowed, true);
    assert.equal(flaggedLeg.wheelchairAccessible, true);

    // London/Lille stops are outside German time: the board and journey carry the zone hint.
    assert.match(board.result.content[1]?.text ?? '', /outside German time \(Europe\/London/);
    assert.match(journeys.result.content[1]?.text ?? '', /Europe\/London, Europe\/Paris/);

    // find_stations has no times: a foreign station in the candidates gets no zone hint.
    const stations = await c.callTool('find_stations', { query: 'Wien Hauptbahnhof' }, { timeoutMs: 30000 });
    assert.equal(JSON.parse(stations.result.content[0].text)[0].tz, 'Europe/Vienna');
    assert.doesNotMatch(stations.result.content[1]?.text ?? '', /outside German time/);

    // Every result ends with the attribution line, here for another MOTIS instance (the fake
    // backend), so it names that instance instead of Transitous.
    for (const res of [board, journeys, stations]) {
      const last = (res.result.content[1]?.text ?? '').split('\n').at(-1);
      assert.ok(last.startsWith('- attribution: '), last);
      assert.ok(last.includes(`the MOTIS instance at http://127.0.0.1:${fake.address().port}`), last);
      assert.ok(last.includes('[OpenStreetMap](https://www.openstreetmap.org/copyright)'), last);
      assert.ok(!last.includes('motis-client'), 'no versions in the attribution line');
    }
  } finally {
    await c.close();
    await new Promise((resolve) => fake.close(resolve));
  }
});
