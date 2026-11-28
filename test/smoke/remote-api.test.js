// Smoke tests: these hit the real Transitous/MOTIS backend (via src/motis.ts),
// so they need network access. NOT part of `npm test` — run
// explicitly with `npm run test:smoke`, not in a tight loop or CI cron (transitous.org
// is a volunteer-run community service — see README > Data source & usage policy).
//
// These run as one realistic user story rather than isolated calls: resolve two
// stations by name, pull a live departures board, plan an actual journey between
// them, then track the real trip that journey returned — passing real IDs between
// calls the same way Claude does when chaining these tools in a conversation.
// That's a stronger confirmation that "the MCP server and API work" than pinging
// endpoints in isolation. Station IDs from this backend are opaque GTFS-style
// strings (not DB IBNRs), so — unlike a HAFAS-based backend — there's no
// well-known constant ID to fall back on; every ID used below is resolved live.
//
// A failure here can mean either a real regression or that the public transitous.org
// instance is temporarily down/overloaded (it's "best-effort", no uptime guarantee).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { McpTestClient } from '../helpers/mcp-client.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function assertLiveSuccess(res, what) {
  const text = res.result.content[0].text;
  assert.ok(!res.result.isError, `${what} failed: ${text}`);
  return text;
}

function firstStationId(text, label) {
  const results = JSON.parse(text);
  const stop = results.find((loc) => loc.type === 'stop' || loc.type === 'station');
  assert.ok(stop?.id, `expected at least one stop/station result for ${label}, got: ${text}`);
  return stop.id;
}

// UTC offset ("+01:00") of an instant in an IANA zone, computed independently of the server.
function offsetIn(iso, tz) {
  const name = new Intl.DateTimeFormat('en-GB', { timeZone: tz, timeZoneName: 'longOffset' })
    .formatToParts(new Date(iso)).find((p) => p.type === 'timeZoneName').value;
  return name === 'GMT' ? '+00:00' : name.replace('GMT', '');
}

// Every board entry must carry its stop's time zone and be expressed in it (station-local).
function assertStationLocal(entries, expectedTz, label) {
  assert.ok(entries.length > 0, `expected at least one entry for ${label}`);
  for (const e of entries) {
    assert.equal(e.stop?.tz, expectedTz, `${label}: unexpected stop.tz in ${JSON.stringify(e)}`);
    // Cancelled entries have no realtime `when` (null -> pruned), only `plannedWhen`.
    for (const t of [e.when, e.plannedWhen].filter(Boolean)) {
      assert.ok(t.endsWith(offsetIn(t, expectedTz)), `${label}: ${t} is not in ${expectedTz} local time`);
    }
  }
}

// Every change between consecutive transit legs (incl. any walk in between) takes >= `minutes`.
function assertTransfersAtLeast(transit, minutes) {
  for (let i = 1; i < transit.length; i++) {
    const gap = (Date.parse(transit[i].departure) - Date.parse(transit[i - 1].arrival)) / 60000;
    assert.ok(gap >= minutes, `transfer of ${gap} min < ${minutes} between ${transit[i - 1].line?.name} and ${transit[i].line?.name}`);
  }
}

let client;
let originId; // resolved from a real find_stations call, then reused below
let destinationId;
let trackableLeg; // { tripId } pulled from a real plan_journey result, if any
let firstPage; // { laterRef, firstDeparture } of that plan_journey result

before(async () => {
  client = new McpTestClient();
  await client.initialize();
});

after(async () => {
  await client.close();
});

test('find_stations resolves "Berlin Hbf" to a real station ID', async () => {
  const res = await client.callTool('find_stations', { query: 'Berlin Hbf' }, { timeoutMs: 20000 });
  originId = firstStationId(assertLiveSuccess(res, 'find_stations'), 'Berlin Hbf');
});

test('find_stations resolves "München Hauptbahnhof" to a real station ID', async () => {
  await sleep(1000);
  const res = await client.callTool('find_stations', { query: 'München Hauptbahnhof' }, { timeoutMs: 20000 });
  destinationId = firstStationId(assertLiveSuccess(res, 'find_stations'), 'München Hauptbahnhof');
});

test('get_stop returns the station with time zone, products and lines by product', async () => {
  await sleep(1000);
  assert.ok(originId, 'origin must have been resolved by an earlier test');
  const res = await client.callTool('get_stop', { id: originId }, { timeoutMs: 20000 });
  const text = assertLiveSuccess(res, 'get_stop');
  const stop = JSON.parse(text);
  assert.match(stop.name ?? '', /Berlin/, `unexpected name: ${text.slice(0, 300)}`);
  assert.equal(stop.tz, 'Europe/Berlin');
  for (const p of ['nationalExpress', 'regional', 'suburban']) assert.ok(stop.products?.includes(p), `missing product ${p}: ${stop.products}`);
  // Lines come from the MOTIS stop endpoint's routes: grouped by product, capped at 50 each.
  assert.ok(stop.lines && typeof stop.lines === 'object', `expected lines, got: ${text.slice(0, 300)}`);
  for (const [product, names] of Object.entries(stop.lines)) {
    assert.ok(names.length > 0 && names.length <= 50, `${product}: ${names.length} lines`);
  }
  assert.ok(stop.lines.suburban?.some((n) => /^S\s?\d/.test(n)), `expected S-Bahn lines: ${stop.lines.suburban}`);
  assert.ok(text.length < 20_000, `get_stop output is ${text.length} characters`);
});

test('get_departures returns a live board for the station find_stations resolved', async () => {
  await sleep(1000);
  assert.ok(originId, 'origin must have been resolved by an earlier test');

  // Two kinds of transport: the board's `mode` filter is sent as one comma-separated value.
  const kinds = ['suburban', 'subway'];
  const res = await client.callTool('get_departures', { stopId: originId, duration: 10, products: kinds }, { timeoutMs: 20000 });
  const text = assertLiveSuccess(res, 'get_departures');
  const parsed = JSON.parse(text);
  assert.ok(parsed && typeof parsed === 'object', `expected an object response, got: ${text}`);
  assertStationLocal(parsed.departures ?? [], 'Europe/Berlin', 'Berlin board');
  for (const d of parsed.departures) assert.ok(kinds.includes(d.line?.product), `unexpected product: ${JSON.stringify(d.line)}`);
});

test('a station outside CET (London St Pancras) gets station-local times', async () => {
  await sleep(1000);
  const found = await client.callTool('find_stations', { query: 'London St Pancras International' }, { timeoutMs: 20000 });
  const londonId = firstStationId(assertLiveSuccess(found, 'find_stations'), 'London St Pancras International');
  await sleep(1000);
  const res = await client.callTool('get_departures', { stopId: londonId, duration: 30, results: 5 }, { timeoutMs: 20000 });
  const parsed = JSON.parse(assertLiveSuccess(res, 'get_departures'));
  // GMT (+00:00) in winter, BST (+01:00) in summer - never Berlin's offset.
  assertStationLocal(parsed.departures ?? [], 'Europe/London', 'London board');
});

test('plan_journey plans a real trip between the two resolved stations', async () => {
  await sleep(1000);
  assert.ok(originId && destinationId, 'origin/destination must have been resolved by earlier tests');

  const res = await client.callTool('plan_journey', { from: originId, to: destinationId }, { timeoutMs: 20000 });
  const text = assertLiveSuccess(res, 'plan_journey');
  const parsed = JSON.parse(text);
  assert.ok(Array.isArray(parsed.journeys) && parsed.journeys.length > 0, `expected at least one journey, got: ${text}`);

  const legWithTrip = parsed.journeys.flatMap((j) => j.legs ?? []).find((leg) => leg.tripId);
  trackableLeg = legWithTrip ? { tripId: legWithTrip.tripId } : null;
  assert.ok(parsed.laterRef, `expected a laterRef page cursor, got: ${text}`);
  firstPage = { laterRef: parsed.laterRef, firstDeparture: parsed.journeys[0].legs[0].departure };
});

test('plan_journey pages on with laterThan, filtered to Deutschlandticket products', async () => {
  await sleep(1000);
  assert.ok(firstPage, 'the previous plan_journey must have returned a laterRef');
  const allowed = ['regional', 'suburban', 'subway', 'tram', 'bus', 'ferry'];
  const res = await client.callTool('plan_journey', {
    from: originId,
    to: destinationId,
    laterThan: firstPage.laterRef,
    products: allowed,
    minTransferTime: 10,
    results: 2,
  }, { timeoutMs: 20000 });
  const text = assertLiveSuccess(res, 'plan_journey (laterThan + products)');
  const parsed = JSON.parse(text);
  assert.ok(parsed.journeys?.length > 0, `expected journeys, got: ${text}`);
  for (const j of parsed.journeys) {
    assert.ok(Date.parse(j.legs[0].departure) >= Date.parse(firstPage.firstDeparture), 'next page starts later');
    const transit = j.legs.filter((l) => !l.walking);
    for (const l of transit) {
      assert.ok(allowed.includes(l.line?.product), `unexpected product in ${JSON.stringify(l.line)}`);
    }
    assertTransfersAtLeast(transit, 10);
  }
});

// Ingolstadt -> Bremen has no direct train, so every journey has at least one transfer and
// the 30-minute minimum is actually exercised (Berlin -> München often runs direct).
test('plan_journey honours a long minTransferTime (30 minutes, Ingolstadt -> Bremen)', async () => {
  await sleep(1000);
  const from = firstStationId(assertLiveSuccess(
    await client.callTool('find_stations', { query: 'Ingolstadt Hbf' }, { timeoutMs: 20000 }), 'find_stations'), 'Ingolstadt Hbf');
  await sleep(1000);
  const to = firstStationId(assertLiveSuccess(
    await client.callTool('find_stations', { query: 'Bremen Hbf' }, { timeoutMs: 20000 }), 'find_stations'), 'Bremen Hbf');
  await sleep(1000);
  const res = await client.callTool('plan_journey', { from, to, minTransferTime: 30, results: 2 }, { timeoutMs: 20000 });
  const text = assertLiveSuccess(res, 'plan_journey (minTransferTime 30)');
  const parsed = JSON.parse(text);
  assert.ok(parsed.journeys?.length > 0, `expected journeys, got: ${text}`);
  for (const j of parsed.journeys) {
    const transit = j.legs.filter((l) => !l.walking);
    assert.ok(transit.length >= 2, `expected at least one transfer: ${JSON.stringify(transit.map((l) => l.line?.name))}`);
    assertTransfersAtLeast(transit, 30);
  }
});

// Two via stops with their own stays (MOTIS' maximum).
test('plan_journey via Leipzig (60-minute stay) and Nürnberg (30 minutes)', async () => {
  await sleep(1000);
  const found = await client.callTool('find_stations', { query: 'Leipzig Hbf' }, { timeoutMs: 20000 });
  const viaId = firstStationId(assertLiveSuccess(found, 'find_stations'), 'Leipzig Hbf');
  await sleep(1000);
  const found2 = await client.callTool('find_stations', { query: 'Nürnberg Hbf' }, { timeoutMs: 20000 });
  const via2Id = firstStationId(assertLiveSuccess(found2, 'find_stations'), 'Nürnberg Hbf');
  await sleep(1000);
  const res = await client.callTool('plan_journey', {
    from: originId,
    to: destinationId,
    via: [viaId, via2Id],
    viaMinimumStay: [60, 30],
    results: 2,
  }, { timeoutMs: 20000 });
  const text = assertLiveSuccess(res, 'plan_journey (via)');
  const parsed = JSON.parse(text);
  assert.ok(parsed.journeys?.length > 0, `expected journeys, got: ${text}`);
  for (const j of parsed.journeys) {
    const transit = j.legs.filter((l) => !l.walking);
    const stayAt = (place, min) => transit.findIndex((l, i) => i + 1 < transit.length && place.test(l.destination?.name ?? '') &&
      (Date.parse(transit[i + 1].departure) - Date.parse(l.arrival)) / 60000 >= min);
    const legs = JSON.stringify(transit.map((l) => [l.line?.name, l.destination?.name, l.arrival]));
    const leipzig = stayAt(/Leipzig/, 60);
    assert.ok(leipzig >= 0, `expected a stay of >= 60 min in Leipzig: ${legs}`);
    // Nürnberg's stations may be named in English ("Nuremberg central ...").
    assert.ok(stayAt(/Nürnberg|Nuremberg/, 30) > leipzig, `expected a later stay of >= 30 min in Nürnberg: ${legs}`);
  }
});

// Berlin -> Potsdam: the Berlin S-Bahn data confirms bike carriage and accessibility, whereas
// long-distance trains carry no bike data (bike: true finds nothing for Berlin -> München).
test('plan_journey with bike transport and wheelchair routing (Berlin -> Potsdam)', async () => {
  await sleep(1000);
  const found = await client.callTool('find_stations', { query: 'Potsdam Hbf' }, { timeoutMs: 20000 });
  const potsdamId = firstStationId(assertLiveSuccess(found, 'find_stations'), 'Potsdam Hbf');
  await sleep(1000);
  const res = await client.callTool('plan_journey', {
    from: originId, to: potsdamId, bike: true, wheelchair: true, results: 2,
  }, { timeoutMs: 20000 });
  const text = assertLiveSuccess(res, 'plan_journey (bike + wheelchair)');
  const parsed = JSON.parse(text);
  assert.ok(parsed.journeys?.length > 0, `expected journeys, got: ${text}`);
  for (const l of parsed.journeys.flatMap((j) => j.legs).filter((l) => !l.walking)) {
    assert.equal(l.bikesAllowed, true, `bike not allowed on ${l.line?.name}`);
    // Vehicles are not filtered for wheelchairs; the flag appears only where the data confirms it.
    assert.ok(l.wheelchairAccessible === undefined || l.wheelchairAccessible === true);
  }
});

test('get_trip returns realtime data for a leg of the planned journey', async (t) => {
  if (!trackableLeg) {
    t.skip('planned journey had no leg with a tripId to track (e.g. a walking-only result)');
    return;
  }
  await sleep(1000);

  const res = await client.callTool('get_trip', trackableLeg, { timeoutMs: 20000 });
  const text = assertLiveSuccess(res, 'get_trip');
  const parsed = JSON.parse(text);
  assert.ok(parsed?.trip, `expected a trip object, got: ${text}`);
  // A whole vehicle run between two big cities always has intermediate stops; an empty
  // list means stopovers were not requested from the client (regression guard).
  assert.ok(parsed.trip.stopovers?.length > 0, `expected intermediate stopovers, got: ${text}`);
});
