// Offline tests for src/compact.ts: raw MOTIS responses (as src/motis.ts returns them) ->
// compact tool output. The rules are in docs/backend-behaviour.md > "Response parsing";
// whole recorded responses are covered by the golden tests (golden.test.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  prune,
  compactBoard,
  compactJourneys,
  compactLocations,
  compactStop,
  compactTrip,
  toZone,
} from '../../dist/compact.js';

const place = (over = {}) => ({
  name: 'S+U Berlin Hauptbahnhof',
  stopId: 'de-VBB_de:11000:900003201:3:54',
  parentId: 'de-VBB_de:11000:900003201',
  lat: 52.525, lon: 13.369,
  tz: 'Europe/Berlin',
  scheduledDeparture: '2026-11-26T14:48:00Z',
  departure: '2026-11-26T14:50:00Z',
  scheduledArrival: '2026-11-26T14:47:00Z',
  arrival: '2026-11-26T14:49:00Z',
  scheduledTrack: '15',
  track: '15',
  ...over,
});

const stopTime = (over = {}, placeOver = {}) => ({
  place: place(placeOver),
  mode: 'SUBURBAN',
  realTime: true,
  headsign: 'S Ahrensfelde Bhf (Berlin)',
  tripFrom: { name: 'S Potsdam Hauptbahnhof', stopId: 'p' },
  agencyName: 'S-Bahn Berlin GmbH',
  tripId: '20261126_15:11_de-VBB_308741214',
  displayName: 'S7',
  ...over,
});

test('prune drops null/undefined/empty values but keeps 0, false and empty strings', () => {
  assert.deepEqual(
    prune({ a: null, b: undefined, c: [], d: {}, e: 0, f: false, g: '', h: [null, { x: null }], i: { j: [] } }),
    { e: 0, f: false, g: '' },
  );
});

test('toZone keeps the instant and switches to the station-local offset (incl. DST)', () => {
  assert.equal(toZone('2026-11-14T12:00:00Z', 'Europe/London'), '2026-11-14T12:00:00+00:00');
  assert.equal(toZone('2026-07-01T11:00:00Z', 'Europe/London'), '2026-07-01T12:00:00+01:00');
  assert.equal(toZone('2026-11-14T12:00:00Z', 'Europe/Berlin'), '2026-11-14T13:00:00+01:00');
  assert.equal(toZone('2026-07-01T11:00:00Z', 'Europe/Berlin'), '2026-07-01T13:00:00+02:00');
  assert.equal(toZone('2026-11-14T12:00:00Z', 'America/New_York'), '2026-11-14T07:00:00-05:00');
  assert.equal(toZone('2026-11-14T12:00:00Z', 'Asia/Kolkata'), '2026-11-14T17:30:00+05:30');
  assert.equal(toZone('2026-11-14T23:30:00Z', 'Europe/Berlin'), '2026-11-15T00:30:00+01:00', 'date change');
  assert.equal(toZone('2026-11-14T13:00:00+01:00', 'Europe/London'), '2026-11-14T12:00:00+00:00', 'offset input');
  for (const tz of ['Europe/London', 'Asia/Kolkata', 'America/New_York']) {
    const iso = '2026-07-01T11:00:00Z';
    assert.equal(new Date(toZone(iso, tz)).getTime(), new Date(iso).getTime(), `instant must not change (${tz})`);
  }
});

test('toZone uses German time for missing/unknown zones and keeps invalid input', () => {
  assert.equal(toZone('2026-11-14T12:00:00Z', undefined), '2026-11-14T13:00:00+01:00');
  assert.equal(toZone('2026-11-14T12:00:00Z', ''), '2026-11-14T13:00:00+01:00');
  assert.equal(toZone('2026-11-14T12:00:00Z', 'Mars/Olympus_Mons'), '2026-11-14T13:00:00+01:00');
  assert.equal(toZone('not a time', 'Europe/London'), 'not a time');
  assert.equal(toZone(null, 'Europe/London'), null);
});

test('board entry: realtime time and delay, parent station id, line, direction', () => {
  const [d] = compactBoard({ stopTimes: [stopTime()] }, 'departure').departures;
  assert.deepEqual(d, {
    tripId: '20261126_15:11_de-VBB_308741214',
    when: '2026-11-26T15:50:00+01:00',
    plannedWhen: '2026-11-26T15:48:00+01:00',
    delay: 120,
    platform: '15',
    line: { name: 'S7', product: 'suburban', mode: 'train', operator: 'S-Bahn Berlin GmbH' },
    direction: 'S Ahrensfelde Bhf (Berlin)',
    stop: { id: 'de-VBB_de:11000:900003201', name: 'S+U Berlin Hauptbahnhof', tz: 'Europe/Berlin' },
  });
});

test('board entry: a placeholder line name "?" and an empty operator are dropped, product stays', () => {
  const [d] = compactBoard(
    { stopTimes: [stopTime({ displayName: '?', agencyName: '', mode: 'REGIONAL_RAIL' })] },
    'departure',
  ).departures;
  assert.equal(d.line.name, undefined);
  assert.equal('operator' in d.line, false);
  assert.equal(d.line.product, 'regional');
  const [r] = compactBoard({ stopTimes: [stopTime({ displayName: '?', routeShortName: 'RE5' })] }, 'departure').departures;
  assert.equal(r.line.name, 'RE5', 'falls back to routeShortName');
});

test('board entry: planned values equal to realtime ones are omitted, a 0 delay is kept', () => {
  const [d] = compactBoard({ stopTimes: [stopTime({}, { departure: '2026-11-26T14:48:00Z' })] }, 'departure').departures;
  assert.equal(d.when, '2026-11-26T15:48:00+01:00');
  assert.equal(d.plannedWhen, undefined);
  assert.equal(d.delay, 0);
});

test('board entry: realtime fields count only with realTime', () => {
  const [d] = compactBoard({ stopTimes: [stopTime({ realTime: false })] }, 'departure').departures;
  assert.equal(d.when, '2026-11-26T15:48:00+01:00', 'planned time');
  assert.equal(d.delay, undefined);
});

test('board entry: platform change keeps the planned platform', () => {
  const [d] = compactBoard({ stopTimes: [stopTime({}, { track: '16' })] }, 'departure').departures;
  assert.deepEqual([d.platform, d.plannedPlatform], ['16', '15']);
});

test('board entry: cancelled has no current time or platform, and a remark', () => {
  const st = stopTime({ cancelled: true, pickupDropoffType: 'NOT_ALLOWED' });
  const [a] = compactBoard({ stopTimes: [st] }, 'arrival').arrivals;
  assert.equal(a.cancelled, true);
  assert.equal(a.when, undefined);
  assert.equal(a.plannedWhen, '2026-11-26T15:47:00+01:00');
  assert.equal(a.platform, undefined);
  assert.equal(a.plannedPlatform, '15');
  assert.deepEqual(a.remarks, [{ type: 'warning', summary: 'Stop cancelled', text: 'Stop cancelled' }]);
  const [b] = compactBoard({ stopTimes: [stopTime({ tripCancelled: true })] }, 'departure').departures;
  assert.equal(b.cancelled, true, 'tripCancelled counts too');
  const [c] = compactBoard({ stopTimes: [stopTime({ pickupDropoffType: 'NOT_ALLOWED' })] }, 'departure').departures;
  assert.equal(c.remarks[0].summary, 'Entry not possible');
});

test('board entry for arrivals: origin from tripFrom, no direction, arrival times', () => {
  const [a] = compactBoard({ stopTimes: [stopTime()] }, 'arrival').arrivals;
  assert.equal(a.origin, 'S Potsdam Hauptbahnhof');
  assert.equal(a.direction, undefined);
  assert.equal(a.when, '2026-11-26T15:49:00+01:00');
});

test('board entry outside German time is station-local; empty boards are tolerated', () => {
  const st = stopTime({}, { tz: 'Europe/London', departure: undefined });
  const [d] = compactBoard({ stopTimes: [{ ...st, realTime: false }] }, 'departure').departures;
  assert.equal(d.when, '2026-11-26T14:48:00+00:00');
  assert.equal(d.stop.tz, 'Europe/London');
  assert.deepEqual(compactBoard({}, 'departure'), {});
  assert.deepEqual(compactBoard(null, 'arrival'), {});
});

test('board alerts are listed once and referenced by index', () => {
  const closure = { headerText: 'Part Closure', descriptionText: 'No service', severityLevel: 'SEVERE', cause: 'MAINTENANCE' };
  const special = { headerText: 'Special Service', descriptionText: 'Extra trains' };
  const board = compactBoard({
    stopTimes: [
      stopTime({}, { alerts: [closure, special] }),
      stopTime({}, { alerts: [{ ...closure }] }),
      stopTime(),
    ],
  }, 'departure');
  assert.deepEqual(board.alerts, [
    { type: 'warning', summary: 'Part Closure', text: 'No service' },
    { type: 'hint', summary: 'Special Service', text: 'Extra trains' },
  ]);
  assert.deepEqual(board.departures.map((d) => d.alerts), [[0, 1], [0], undefined]);
  assert.equal(board.departures[0].remarks, undefined, 'stop alerts are not repeated as remarks');
});

test('compactLocations: address from areas, products from modes', () => {
  const [s] = compactLocations([{
    type: 'STOP', name: 'Berlin Hbf', id: 'x_1', lat: 52.52, lon: 13.37, tz: 'Europe/Berlin',
    areas: [
      { name: 'Deutschland', adminLevel: 2 },
      { name: 'Berlin', adminLevel: 4, unique: true, default: true },
      { name: 'Mitte', adminLevel: 9 },
    ],
    modes: ['BUS', 'HIGHSPEED_RAIL', 'COACH', 'NIGHT_RAIL', 'LONG_DISTANCE', 'RIDE_SHARING'],
    tokens: [[0, 6]], score: 1,
  }]);
  assert.deepEqual(s, {
    id: 'x_1', type: 'station', name: 'Berlin Hbf', address: 'Berlin, Deutschland',
    latitude: 52.52, longitude: 13.37, tz: 'Europe/Berlin',
    products: ['nationalExpress', 'national', 'bus', 'coach'],
  });
  assert.deepEqual(compactLocations(null), []);
});

test('compactStop: lines grouped by product, deduplicated, sorted, unnamed routes skipped', () => {
  const routes = [
    { routeShortName: 'RE4', mode: 'REGIONAL_RAIL' },
    { routeShortName: 'RB21', mode: 'REGIONAL_RAIL' },
    { routeShortName: 'RE4', mode: 'REGIONAL_RAIL' },
    { routeShortName: '650', mode: 'BUS' },
    { routeShortName: '64', mode: 'BUS' },
    { routeShortName: '', routeLongName: 'EN METROPOL', mode: 'NIGHT_RAIL' },
    { routeShortName: '', routeLongName: '', mode: 'HIGHSPEED_RAIL' },
    { routeShortName: 'Seilbahn', mode: 'AERIAL_LIFT' },
  ];
  const stop = compactStop({ place: { name: 'Wustermark', stopId: 'w' }, routes });
  assert.deepEqual(stop.lines, { national: ['EN METROPOL'], regional: ['RB21', 'RE4'], bus: ['64', '650'], other: ['Seilbahn'] });
  assert.deepEqual(Object.keys(stop.lines), ['national', 'regional', 'bus', 'other'], 'display order');
  assert.deepEqual(stop.products, ['nationalExpress', 'national', 'regional', 'bus'], 'products from routes when the place has no modes');
  assert.equal(stop.moreLines, undefined);

  const many = Array.from({ length: 60 }, (_, i) => ({ routeShortName: String(i + 1), mode: 'BUS' }));
  const capped = compactStop({ place: { stopId: 'x' }, routes: many });
  assert.equal(capped.lines.bus.length, 50);
  assert.equal(capped.lines.bus[49], '50', 'numeric sort');
  assert.equal(capped.moreLines, true);
});

test('compactStop: the place of a stop response, parent id for platform stops', () => {
  assert.deepEqual(compactStop({ place: { name: 'Berlin Hauptbahnhof', stopId: 's', lat: 1, lon: 2, tz: 'Europe/Berlin', modes: ['TRAM'] } }), {
    id: 's', type: 'station', name: 'Berlin Hauptbahnhof', latitude: 1, longitude: 2, tz: 'Europe/Berlin', products: ['tram'],
  });
  assert.equal(compactStop({ place: { name: 'Gleis 1', stopId: 's:1', parentId: 's' } }).id, 's');
  assert.deepEqual(compactStop({}), {});
});

const transitLeg = (over = {}) => ({
  mode: 'HIGHSPEED_RAIL',
  from: { ...place(), name: 'Berlin Hbf' },
  to: { name: 'Lille-Europe', stopId: 'fr_1', tz: 'Europe/Paris', scheduledTrack: '4', track: '5', lat: 50.6, lon: 3.1 },
  scheduledStartTime: '2026-11-20T09:01:00Z',
  startTime: '2026-11-20T09:01:00Z',
  scheduledEndTime: '2026-11-20T10:20:00Z',
  endTime: '2026-11-20T10:23:00Z',
  realTime: true,
  headsign: 'Paris Nord',
  agencyName: 'Eurostar',
  tripId: 't1',
  displayName: 'EST 9116',
  ...over,
});

test('compactJourneys: times in each end\'s zone, platforms, delays, page cursors', () => {
  const out = compactJourneys({
    itineraries: [{ id: 'refresh-token', legs: [transitLeg()] }],
    previousPageCursor: 'EARLIER|1',
    nextPageCursor: 'LATER|2',
  });
  assert.deepEqual(out, {
    journeys: [{
      legs: [{
        origin: { id: 'de-VBB_de:11000:900003201', name: 'Berlin Hbf', tz: 'Europe/Berlin' },
        destination: { id: 'fr_1', name: 'Lille-Europe', tz: 'Europe/Paris' },
        departure: '2026-11-20T10:01:00+01:00',
        departureDelay: 0,
        departurePlatform: '15',
        arrival: '2026-11-20T11:23:00+01:00',
        plannedArrival: '2026-11-20T11:20:00+01:00',
        arrivalDelay: 180,
        arrivalPlatform: '5',
        plannedArrivalPlatform: '4',
        tripId: 't1',
        line: { name: 'EST 9116', product: 'nationalExpress', mode: 'train', operator: 'Eurostar' },
        direction: 'Paris Nord',
      }],
    }],
    earlierRef: 'EARLIER|1',
    laterRef: 'LATER|2',
  });
});

test('compactJourneys: walking legs with distance (fallback: straight line, at least 50 m)', () => {
  const a = { name: 'A', lat: 52.5200, lon: 13.4000, tz: 'Europe/Berlin' };
  const b = { name: 'B', lat: 52.5290, lon: 13.4000, tz: 'Europe/Berlin' }; // ~1 km north
  const walk = { mode: 'WALK', from: a, to: b, scheduledStartTime: '2026-11-20T09:00:00Z', scheduledEndTime: '2026-11-20T09:12:00Z', realTime: false };
  const [given, computed, short] = compactJourneys({
    itineraries: [{ legs: [{ ...walk, distance: 980.4 }, walk, { ...walk, to: a }] }],
  }).journeys[0].legs;
  assert.equal(given.distance, 980.4);
  assert.equal(given.walking, true);
  assert.equal(given.tripId, undefined);
  assert.equal(given.departurePlatform, undefined);
  assert.ok(Math.abs(computed.distance - 1001) <= 2, `computed ${computed.distance}`);
  assert.equal(short.distance, 50);
});

test('compactJourneys: only confirmed bike/wheelchair flags, cancellation, alerts as remarks', () => {
  const legs = compactJourneys({
    itineraries: [{
      legs: [
        transitLeg({ bikesAllowed: true, wheelchairAccessible: 'ACCESSIBLE', alerts: [{ headerText: 'Bauarbeiten', descriptionText: 'Umleitung', severityLevel: 'WARNING' }] }),
        // Feeds without the information come back like this - not a confirmed "no".
        transitLeg({ bikesAllowed: false, wheelchairAccessible: 'NOT_ACCESSIBLE', cancelled: true }),
      ],
    }],
  }).journeys[0].legs;
  assert.equal(legs[0].bikesAllowed, true);
  assert.equal(legs[0].wheelchairAccessible, true);
  assert.deepEqual(legs[0].remarks, [{ type: 'warning', summary: 'Bauarbeiten', text: 'Umleitung' }]);
  assert.equal(legs[1].bikesAllowed, undefined);
  assert.equal(legs[1].wheelchairAccessible, undefined);
  assert.equal(legs[1].cancelled, true);
});

test('compactTrip: the run\'s first leg, stopovers in their own zones with a shared platform', () => {
  const out = compactTrip({
    legs: [transitLeg({
      intermediateStops: [
        { name: 'Ebbsfleet', stopId: 'gb_2', tz: 'Europe/London', scheduledArrival: '2026-11-20T09:18:00Z', arrival: '2026-11-20T09:19:00Z', scheduledDeparture: '2026-11-20T09:20:00Z', departure: '2026-11-20T09:21:00Z', scheduledTrack: '2' },
        { name: 'No zone', stopId: 'x_1', scheduledArrival: '2026-11-20T09:50:00Z', cancelled: true },
      ],
    })],
  }, 'requested');
  assert.equal(out.trip.id, 't1');
  assert.equal(out.trip.departure, '2026-11-20T10:01:00+01:00');
  const [ebbsfleet, none] = out.trip.stopovers;
  assert.deepEqual(ebbsfleet, {
    stop: { id: 'gb_2', name: 'Ebbsfleet', tz: 'Europe/London' },
    departure: '2026-11-20T09:21:00+00:00',
    plannedDeparture: '2026-11-20T09:20:00+00:00',
    departureDelay: 60,
    departurePlatform: '2',
    arrival: '2026-11-20T09:19:00+00:00',
    plannedArrival: '2026-11-20T09:18:00+00:00',
    arrivalDelay: 60,
    arrivalPlatform: '2',
  });
  assert.equal(none.cancelled, true);
  assert.equal(none.arrival, undefined);
  assert.equal(none.plannedArrival, '2026-11-20T10:50:00+01:00', 'no tz: German time');
  assert.equal(compactTrip({ legs: [transitLeg({ tripId: undefined })] }, 'requested').trip.id, 'requested');
  assert.deepEqual(compactTrip({}), {});
});
