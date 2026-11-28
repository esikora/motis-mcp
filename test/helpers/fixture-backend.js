// A local fake MOTIS backend that serves recorded raw responses from test/fixtures/motis/.
// No external network. Used by the golden tests and the end-to-end protocol tests.
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const fixture = (name) =>
  readFileSync(fileURLToPath(new URL(`../fixtures/motis/${name}`, import.meta.url)), 'utf8');

/**
 * Starts a server whose responses are chosen by `route(url)` (a URL object), which returns
 * a fixture file name or a JSON string. Returns { url, requests, close() }.
 */
export async function startFixtureBackend(route) {
  const requests = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    requests.push(url);
    const answer = route(url);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(answer.endsWith('.json') ? fixture(answer) : answer);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    requests,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

/** The recorded Berlin/Leipzig/London responses, chosen by endpoint and parameters. */
export function recordedRoute(url) {
  const p = url.pathname;
  if (p.endsWith('/geocode')) return 'geocode-berlin-hbf.json';
  if (p.endsWith('/stop')) return 'stop-berlin-hbf.json';
  if (p.endsWith('/stoptimes')) {
    if (url.searchParams.get('stopId')?.startsWith('gb')) return 'stoptimes-london-st-pancras.json';
    return url.searchParams.get('arriveBy') === 'true'
      ? 'stoptimes-berlin-hbf-arrivals.json'
      : 'stoptimes-berlin-hbf-departures.json';
  }
  if (p.endsWith('/plan')) {
    return url.searchParams.get('fromPlace')?.startsWith('gb') ? 'plan-london-paris.json' : 'plan-berlin-leipzig.json';
  }
  if (p.endsWith('/trip')) return 'trip-berlin-leipzig.json';
  return '[]';
}

/** The tool calls whose outputs are kept as golden files (test/fixtures/golden/). */
export const GOLDEN_CALLS = {
  'find-stations-berlin-hbf': ['find_stations', { query: 'Berlin Hbf' }],
  'get-stop-berlin-hbf': ['get_stop', { id: 'de_x' }],
  'departures-berlin-hbf': ['get_departures', { stopId: 'de_x', results: 30 }],
  'arrivals-berlin-hbf': ['get_arrivals', { stopId: 'de_x', results: 30 }],
  'departures-london': ['get_departures', { stopId: 'gb_x', results: 30 }],
  'journeys-berlin-leipzig': ['plan_journey', { from: 'de_x', to: 'de_y' }],
  'journeys-london-paris': ['plan_journey', { from: 'gb_x', to: 'fr_y' }],
  'trip-berlin-leipzig': ['get_trip', { tripId: 't_x' }],
};
