// Offline tests for the situational result hints in src/hints.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boardHints, journeyHints, stationHints, zoneHints, zones } from '../../dist/hints.js';

const DT = ['regional', 'suburban', 'subway', 'tram', 'bus', 'ferry'];
const journeys = { journeys: [{ legs: [{ origin: { tz: 'Europe/Berlin' }, destination: { tz: 'Europe/Berlin' } }] }] };

test('zones collects every tz in a nested result', () => {
  const found = zones({ a: [{ stop: { tz: 'Europe/London' } }, { tz: 'Europe/Berlin' }], b: { tz: 'Europe/London' } });
  assert.deepEqual([...found].sort(), ['Europe/Berlin', 'Europe/London']);
});

test('zone hint only when a stop is outside German time', () => {
  assert.deepEqual(zoneHints(journeys), []);
  assert.deepEqual(zoneHints({ departures: [{ stop: { name: 'x' } }] }), [], 'no tz at all');
  const [hint] = zoneHints({ departures: [{ stop: { tz: 'Europe/London' } }] });
  assert.match(hint, /Europe\/London/);
  assert.match(hint, /station-local/);
});

test('station hints: none for a clean match', () => {
  assert.deepEqual(stationHints('Berlin Hbf', [{ name: 'Berlin Hauptbahnhof' }, { name: 'Berlin Südkreuz' }]), []);
  assert.deepEqual(stationHints('München Hauptbahnhof', [{ name: 'München Hbf' }]), [], 'Hbf = Hauptbahnhof');
});

test('station hints: empty result, top name lacking query words, duplicate names', () => {
  assert.match(stationHints('Xyzzy', [])[0], /No stops found/);
  assert.match(stationHints('München Hauptbahnhof', [{ name: 'Hauptbahnhof Süd' }])[0], /does not contain every word/);
  const dup = stationHints('Leipzig Hbf', [{ name: 'Leipzig Hbf' }, { name: 'Leipzig Hbf' }]);
  assert.equal(dup.length, 1);
  assert.match(dup[0], /share a name/);
});

test('board hints: paging when more is available, duration when few entries', () => {
  const many = { departures: Array(20).fill({ when: 'x' }), moreAvailable: true };
  assert.match(boardHints(many, 'departures', {})[0], /raise `results`/);
  assert.match(boardHints({ departures: [{}] }, 'departures', {})[0], /Only 1 entry/);
  assert.match(boardHints({}, 'arrivals', { duration: 60 })[0], /Only 0 entries/);
  assert.deepEqual(boardHints({ departures: [{}] }, 'departures', { duration: 720 }), [], 'already at max duration');
  assert.deepEqual(boardHints({ departures: [{}, {}, {}] }, 'departures', {}), []);
});

test('journey hints when nothing was found: bike, maxTransfers, products', () => {
  assert.deepEqual(journeyHints({ journeys: [] }, {}), []);
  const hints = journeyHints({}, { bike: true, maxTransfers: 0, products: ['tram'] });
  assert.equal(hints.length, 3);
  assert.match(hints[0], /bike/);
  assert.match(hints[1], /maxTransfers/);
  assert.match(hints[2], /products/);
});

test('journey hints with results: Deutschlandticket caveat, via, wheelchair', () => {
  assert.deepEqual(journeyHints(journeys, { bike: true, maxTransfers: 1 }), [], 'no advice needed when journeys came back');
  assert.match(journeyHints(journeys, { products: [...DT].reverse() })[0], /Deutschlandticket/);
  assert.deepEqual(journeyHints(journeys, { products: ['regional'] }), [], 'not the Deutschlandticket set');
  assert.match(journeyHints(journeys, { via: 'v' })[0], /via stops/i);
  assert.match(journeyHints(journeys, { wheelchair: true })[0], /confirm it with the operator/);
});
