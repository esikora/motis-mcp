// Compact, agent-friendly projections of raw MOTIS API responses (geocode, stoptimes, plan,
// trip; see src/motis.ts).
//
// Raw responses are large (coordinates, alerts, route colours, …). These functions keep only
// the fields an agent needs to answer travel questions, express every time in its station's
// local time, and drop null/undefined values and empty arrays/objects. The parsing rules
// (realtime, delays, cancellations, platforms, remarks) are in docs/backend-behaviour.md >
// "Response parsing".
//
// Pure functions, no I/O - unit-tested offline in test/unit/compact.test.js and against the
// golden outputs in test/fixtures/golden/.

import { PRODUCT_IDS, productOf, productsOf } from './products.js';

// MOTIS responses are typed by @motis-project/motis-client, but we read them loosely and
// defensively (fields can be missing), so `any` it is.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Raw = any;

/** Zone for places without `tz` (the client formatted everything in German time). */
const DEFAULT_ZONE = 'Europe/Berlin';

/** Recursively drops null/undefined, empty arrays and empty objects. Keeps 0/false/''. */
export function prune<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map(prune).filter((v) => !isEmpty(v)) as T;
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      const p = prune(v);
      if (!isEmpty(p)) out[k] = p;
    }
    return out as T;
  }
  return value;
}

function isEmpty(v: unknown): boolean {
  if (v === null || v === undefined) return true;
  if (Array.isArray(v)) return v.length === 0;
  if (typeof v === 'object') return Object.keys(v as object).length === 0;
  return false;
}

/** Only keep a "planned" value when it differs from the realtime one. */
const ifDiffers = (planned: unknown, actual: unknown) => (planned === actual ? undefined : planned);

const zoneFormats = new Map<string, Intl.DateTimeFormat | null>();

/**
 * Expresses an ISO 8601 timestamp (MOTIS sends UTC) in the given IANA time zone, e.g.
 * `2026-11-20T09:00:00Z` in `Europe/London` -> `2026-11-20T09:00:00+00:00`: same instant,
 * station-local wall-clock time and offset. Without a zone, or with an unknown one, the time
 * is given in German time (Europe/Berlin); an invalid timestamp is returned unchanged.
 */
export function toZone(iso: unknown, tz?: unknown): unknown {
  if (typeof iso !== 'string') return iso;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const format = formatFor(typeof tz === 'string' && tz ? tz : DEFAULT_ZONE) ?? formatFor(DEFAULT_ZONE);
  if (!format) return iso;
  const p = Object.fromEntries(format.formatToParts(date).map((x) => [x.type, x.value]));
  const offset = p.timeZoneName === 'GMT' ? '+00:00' : p.timeZoneName.replace('GMT', '');
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}${offset}`;
}

function formatFor(tz: string): Intl.DateTimeFormat | null {
  let format = zoneFormats.get(tz);
  if (format === undefined) {
    try {
      format = new Intl.DateTimeFormat('en-GB', {
        timeZone: tz,
        year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit',
        hourCycle: 'h23', timeZoneName: 'longOffset',
      });
    } catch {
      format = null; // unknown zone name
    }
    zoneFormats.set(tz, format);
  }
  return format;
}

/**
 * A stop's id: its parent station's id where MOTIS gives one (platform-level stops then share
 * the station's id), else its own.
 */
const stopId = (p: Raw) => p?.parentId || p?.stopId;

/** Minimal reference to a place (stop or coordinate) embedded in a larger response. */
export function placeRef(p: Raw) {
  if (!p) return undefined;
  return { id: stopId(p), name: p.name, tz: p.tz };
}

/**
 * Address line from geocoder areas (city, region, country):
 * matched, unique or default areas plus country and state level, from broad to narrow
 * reversed, without the place's own name.
 */
function address(m: Raw): string | undefined {
  const areas: Raw[] = Array.isArray(m?.areas) ? m.areas : [];
  if (areas.length === 0) return undefined;
  const names = areas.map((a) => String(a?.name ?? ''));
  const matched = areas.findIndex((a) => a?.matched);
  const fallback = areas.find((a) => a?.default);
  if (matched >= 0 && /^[0-9]*$/.test(names[matched])) names[matched] += ` ${fallback?.name}`;
  const picked = areas
    .map((a, i) => ({ a, i }))
    .filter(({ a, i }) => (a.matched || a.unique || a.default || a.adminLevel === 2 || a.adminLevel === 4) && names[i] !== m.name)
    .map(({ i }) => i)
    .sort((x, y) => y - x);
  return picked.map((i) => names[i]).join(', ');
}

/** A geocoder match (find_stations). */
function match(m: Raw) {
  return {
    id: m.id,
    type: 'station',
    name: m.name,
    address: address(m),
    latitude: m.lat,
    longitude: m.lon,
    tz: m.tz,
    products: productsOf(m.modes),
  };
}

/** A stop's own place (get_stop). */
function stopPlace(p: Raw, routes: Raw[]) {
  return {
    id: stopId(p),
    type: p.parentId ? 'stop' : 'station',
    name: p.name,
    latitude: p.lat,
    longitude: p.lon,
    tz: p.tz,
    products: productsOf(p.modes ?? (routes.length ? routes.map((r) => r?.mode) : undefined)),
  };
}

const LINES_PER_PRODUCT = 50;
const byName = new Intl.Collator('en', { numeric: true });

/**
 * Line names of the routes serving a stop, grouped by product in display order, deduplicated
 * (feeds repeat routes, e.g. per direction) and capped per product. Big stations have hundreds
 * of routes, so there is no operator or colour per line.
 */
function stopLines(routes: Raw[]) {
  const groups = new Map<string, Set<string>>();
  for (const r of routes) {
    const name = r?.routeShortName || r?.routeLongName;
    if (!name) continue;
    const product = productOf(r.mode)?.product ?? 'other';
    if (!groups.has(product)) groups.set(product, new Set());
    groups.get(product)!.add(name);
  }
  let truncated = false;
  const lines: Record<string, string[]> = {};
  for (const product of [...PRODUCT_IDS, 'other']) {
    const names = groups.get(product);
    if (!names) continue;
    truncated ||= names.size > LINES_PER_PRODUCT;
    lines[product] = [...names].sort(byName.compare).slice(0, LINES_PER_PRODUCT);
  }
  return { lines, truncated };
}

/** Placeholder names some feeds send instead of a line name (e.g. `"?"`) count as absent. */
const lineName = (n: unknown) =>
  typeof n === 'string' && n.trim() !== '' && n.trim() !== '?' ? n : undefined;

/** Line of a stop time, leg or trip. A placeholder name is dropped; product and mode stay. */
export function line(x: Raw) {
  if (!x?.displayName && !x?.routeShortName) return undefined;
  const kind = productOf(x.mode);
  return {
    name: lineName(x.displayName) ?? lineName(x.routeShortName),
    product: kind?.product,
    mode: kind?.mode,
    operator: x.agencyName || undefined,
  };
}

const NOT_ALLOWED = 'NOT_ALLOWED';

/** Cancelled stop time / place / leg: cancelled flags, or no boarding and no alighting. */
const isCancelled = (x: Raw): boolean =>
  Boolean(
    x?.cancelled || x?.canceled || x?.tripCancelled || x?.pickupDropoffType === NOT_ALLOWED ||
      (x?.pickupType === NOT_ALLOWED && x?.dropoffType === NOT_ALLOWED),
  );

const SEVERITY: Record<string, string> = { WARNING: 'warning', SEVERE: 'warning' };

const alert = (a: Raw) => ({
  type: SEVERITY[a?.severityLevel] ?? 'hint',
  summary: a?.headerText,
  text: a?.descriptionText,
});

/** MOTIS alerts plus a remark when boarding/alighting is not possible. */
export function remarks(x: Raw, isArrival = false) {
  const out: Raw[] = (Array.isArray(x?.alerts) ? x.alerts : []).map(alert);
  if (x?.pickupDropoffType === NOT_ALLOWED) {
    const text = x.cancelled ? 'Stop cancelled' : isArrival ? 'Exit not possible' : 'Entry not possible';
    out.push({ type: 'warning', summary: text, text });
  }
  return out;
}

/**
 * Planned/realtime time and delay in seconds. The realtime value counts only with
 * `realTime`; when cancelled there is no current time, only the planned one.
 */
function when(scheduled: unknown, realtime: unknown, realTime: boolean, cancelled: boolean, tz: unknown) {
  const planned = typeof scheduled === 'string' ? scheduled : undefined;
  const current = realTime && typeof realtime === 'string' ? realtime : undefined;
  const delay = planned && current ? Math.round((Date.parse(current) - Date.parse(planned)) / 1000) : undefined;
  const plannedLocal = toZone(planned, tz);
  const currentLocal = cancelled ? undefined : toZone(current ?? planned, tz);
  return { when: currentLocal, planned: ifDiffers(plannedLocal, currentLocal), delay };
}

/** Current/planned platform; when cancelled only the planned one. */
function platform(scheduledTrack: unknown, track: unknown, cancelled: boolean) {
  const planned = scheduledTrack || undefined;
  const current = cancelled ? undefined : track || planned;
  return { platform: current, planned: ifDiffers(planned, current) };
}

function boardEntry(st: Raw, kind: 'departure' | 'arrival', alertIndex: (a: Raw) => number) {
  const p = st.place ?? {};
  const cancelled = isCancelled(st);
  const arrival = kind === 'arrival';
  const t = when(arrival ? p.scheduledArrival : p.scheduledDeparture, arrival ? p.arrival : p.departure, st.realTime, cancelled, p.tz);
  const pl = platform(p.scheduledTrack, p.track, cancelled);
  return {
    tripId: st.tripId,
    when: t.when,
    plannedWhen: t.planned,
    delay: t.delay,
    cancelled: cancelled || undefined,
    platform: pl.platform,
    plannedPlatform: pl.planned,
    line: line(st),
    ...(arrival ? { origin: st.tripFrom?.name } : { direction: st.headsign }),
    stop: placeRef(p),
    remarks: remarks(st, arrival),
    alerts: (Array.isArray(p.alerts) ? p.alerts : []).map(alertIndex),
  };
}

export function compactLocations(res: Raw) {
  return prune((Array.isArray(res) ? res : []).map(match));
}

/** `stop`: the stop's own place and the lines serving it. */
export function compactStop(res: Raw) {
  if (!res?.place) return {};
  const routes: Raw[] = Array.isArray(res.routes) ? res.routes : [];
  const { lines, truncated } = stopLines(routes);
  return prune({ ...stopPlace(res.place, routes), lines, moreLines: truncated || undefined });
}

/**
 * Board entries carry the alerts of their stop, often the same ones on every entry (and each up
 * to several hundred characters), so the board lists each alert once in `alerts` and entries
 * refer to them by index.
 */
export function compactBoard(res: Raw, kind: 'departure' | 'arrival') {
  const field = kind === 'departure' ? 'departures' : 'arrivals';
  const entries: Raw[] = res?.stopTimes ?? [];
  const alerts: Raw[] = [];
  const seen = new Map<string, number>();
  const alertIndex = (a: Raw) => {
    const compact = alert(a);
    const key = JSON.stringify(compact);
    if (!seen.has(key)) seen.set(key, alerts.push(compact) - 1);
    return seen.get(key)!;
  };
  return prune({ [field]: entries.map((e) => boardEntry(e, kind, alertIndex)), alerts });
}

/** Straight-line distance in metres (fallback for walking legs without `distance`). */
function metres(a: Raw, b: Raw): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(h));
}

/** Departure at `from`, arrival at `to`, each in its own zone. */
function legTimes(l: Raw) {
  const from = l.from ?? {};
  const to = l.to ?? {};
  const depCancelled = isCancelled(from);
  const arrCancelled = isCancelled(to);
  const dep = when(l.scheduledStartTime, l.startTime, l.realTime, depCancelled, from.tz);
  const arr = when(l.scheduledEndTime, l.endTime, l.realTime, arrCancelled, to.tz);
  return { dep, arr, cancelled: depCancelled || arrCancelled };
}

function leg(l: Raw) {
  const { dep, arr, cancelled } = legTimes(l);
  const walking = l.mode === 'WALK';
  const depPl = walking ? undefined : platform(l.from?.scheduledTrack, l.from?.track, isCancelled(l.from));
  const arrPl = walking ? undefined : platform(l.to?.scheduledTrack, l.to?.track, isCancelled(l.to));
  const distance = walking
    ? l.distance || (l.from && l.to ? Math.max(50, Math.round(metres(l.from, l.to))) : undefined)
    : undefined;
  return {
    origin: placeRef(l.from),
    destination: placeRef(l.to),
    departure: dep.when,
    plannedDeparture: dep.planned,
    departureDelay: dep.delay,
    departurePlatform: depPl?.platform,
    plannedDeparturePlatform: depPl?.planned,
    arrival: arr.when,
    plannedArrival: arr.planned,
    arrivalDelay: arr.delay,
    arrivalPlatform: arrPl?.platform,
    plannedArrivalPlatform: arrPl?.planned,
    walking: walking || undefined,
    distance,
    tripId: walking ? undefined : l.tripId,
    line: walking ? undefined : line(l),
    direction: walking ? undefined : l.headsign,
    cancelled: cancelled || l.cancelled || undefined,
    compulsoryReservation: l.reservation === 'COMPULSORY' || undefined,
    // Only confirmed values: feeds without the information come back as false/NOT_ACCESSIBLE.
    bikesAllowed: l.bikesAllowed === true || undefined,
    wheelchairAccessible: l.wheelchairAccessible === 'ACCESSIBLE' || undefined,
    remarks: walking ? undefined : remarks(l),
  };
}

export function compactJourneys(res: Raw) {
  const itineraries: Raw[] = res?.itineraries ?? [];
  return prune({
    journeys: itineraries.map((j) => ({ legs: (j.legs ?? []).map(leg) })),
    // Page cursors, passed back as plan_journey's laterThan/earlierThan.
    earlierRef: res?.previousPageCursor,
    laterRef: res?.nextPageCursor,
  });
}

/** An intermediate stop; arrival and departure share the platform. */
function stopover(s: Raw, realTime: boolean) {
  const cancelled = isCancelled(s);
  const arr = when(s.scheduledArrival, s.arrival, realTime, cancelled, s.tz);
  const dep = when(s.scheduledDeparture, s.departure, realTime, cancelled, s.tz);
  const pl = platform(s.scheduledTrack, s.track, cancelled);
  return {
    stop: placeRef(s),
    departure: dep.when,
    plannedDeparture: dep.planned,
    departureDelay: dep.delay,
    departurePlatform: pl.platform,
    plannedDeparturePlatform: pl.planned,
    arrival: arr.when,
    plannedArrival: arr.planned,
    arrivalDelay: arr.delay,
    arrivalPlatform: pl.platform,
    plannedArrivalPlatform: pl.planned,
    cancelled: cancelled || undefined,
    remarks: remarks(s),
  };
}

/** MOTIS `trip` returns an itinerary whose first leg is the vehicle run. */
export function compactTrip(res: Raw, requestedId?: string) {
  const l = res?.legs?.[0];
  if (!l) return {};
  const { dep, arr, cancelled } = legTimes(l);
  const depPl = platform(l.from?.scheduledTrack, l.from?.track, isCancelled(l.from));
  const arrPl = platform(l.to?.scheduledTrack, l.to?.track, isCancelled(l.to));
  return prune({
    trip: {
      id: l.tripId ?? requestedId,
      line: line(l),
      direction: l.headsign,
      cancelled: cancelled || l.cancelled || undefined,
      origin: placeRef(l.from),
      destination: placeRef(l.to),
      departure: dep.when,
      plannedDeparture: dep.planned,
      departureDelay: dep.delay,
      departurePlatform: depPl.platform,
      plannedDeparturePlatform: depPl.planned,
      arrival: arr.when,
      plannedArrival: arr.planned,
      arrivalDelay: arr.delay,
      arrivalPlatform: arrPl.platform,
      plannedArrivalPlatform: arrPl.planned,
      stopovers: (l.intermediateStops ?? []).map((s: Raw) => stopover(s, Boolean(l.realTime))),
      remarks: remarks(l),
    },
  });
}
