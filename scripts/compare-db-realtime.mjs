#!/usr/bin/env node
// Compares realtime departures of one station between the official DB Timetables API
// and motis-mcp (Transitous). Developer tool, not part of the server or the test suites.
//
// Credentials are read ONLY from environment variables (never from a file path in this
// repo, never printed):
//   DB_TIMETABLE_CLIENT_ID, DB_TIMETABLE_CLIENT_SECRET
// Load them from a file outside the repo with Node's built-in --env-file, e.g.:
//   npm run build
//   node --env-file=<path-outside-repo>/.env scripts/compare-db-realtime.mjs --eva 8000105 --query "Frankfurt(Main)Hbf"
//
// Options:
//   --eva <number>      DB station number (EVA), e.g. 8000105 = Frankfurt(Main)Hbf. Required.
//   --query <name>      Station name for find_stations on the Transitous side. Required unless --stop-id.
//   --stop-id <id>      Use this Transitous stop id instead of searching.
//   --hours <1-6>       Window length in whole hours, starting at the current full hour (default 2).
//
// Request volume (keep it small - transitous.org usage policy, DB plan limit 60/min):
// DB: <hours> x /plan + 1 x /fchg. Transitous: 1 x find_stations + 1-6 board pages.
// See docs/data-sources.md for results of earlier runs.
import { parseArgs } from 'node:util';
import { McpTestClient } from '../test/helpers/mcp-client.js';

const { values: args } = parseArgs({
  options: {
    eva: { type: 'string' },
    query: { type: 'string' },
    'stop-id': { type: 'string' },
    hours: { type: 'string', default: '2' },
  },
});
const fail = (msg) => { console.error(`error: ${msg}`); process.exit(2); };
const clientId = process.env.DB_TIMETABLE_CLIENT_ID;
const apiKey = process.env.DB_TIMETABLE_CLIENT_SECRET;
if (!clientId || !apiKey) fail('DB_TIMETABLE_CLIENT_ID / DB_TIMETABLE_CLIENT_SECRET not set (use node --env-file=<file outside the repo>)');
if (!/^\d{7}$/.test(args.eva ?? '')) fail('--eva must be a 7-digit DB station number');
if (!args.query && !args['stop-id']) fail('--query or --stop-id is required');
const hours = Number(args.hours);
if (!Number.isInteger(hours) || hours < 1 || hours > 6) fail('--hours must be 1-6');

const DB_BASE = 'https://apis.deutschebahn.com/db-api-marketplace/apis/timetables/v1';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// --- Europe/Berlin time helpers (offset taken from Intl, so CET/CEST are both right) ---
function berlin(date) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hour12: false, timeZoneName: 'longOffset',
    }).formatToParts(date).map((x) => [x.type, x.value]),
  );
  const offset = p.timeZoneName === 'GMT' ? '+00:00' : p.timeZoneName.replace('GMT', '');
  return { y: p.year, m: p.month, d: p.day, H: p.hour === '24' ? '00' : p.hour, M: p.minute, offset };
}
const now = new Date();
const b = berlin(now);
const windowStart = new Date(`${b.y}-${b.m}-${b.d}T${b.H}:00:00${b.offset}`);
const windowEnd = new Date(windowStart.getTime() + hours * 3600_000);
const fmtTime = (d) => d.toLocaleTimeString('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' });
// DB times are "YYMMDDHHmm" in Berlin local time.
const dbTime = (x) => {
  if (!x) return undefined;
  const local = `20${x.slice(0, 2)}-${x.slice(2, 4)}-${x.slice(4, 6)}T${x.slice(6, 8)}:${x.slice(8, 10)}:00`;
  return new Date(local + berlin(new Date(local + 'Z')).offset);
};

// --- DB Timetables API ---
async function db(path) {
  const res = await fetch(DB_BASE + path, {
    headers: { 'DB-Client-Id': clientId, 'DB-Api-Key': apiKey, Accept: 'application/xml', 'User-Agent': 'motis-mcp-compare-script' },
  });
  if (res.status === 404) return ''; // outside the API's time window
  if (!res.ok) fail(`DB API ${path} -> HTTP ${res.status}`);
  return res.text();
}
const attrs = (s) => Object.fromEntries([...(s ?? '').matchAll(/(\w+)=["']([^"']*)["']/g)].map((m) => [m[1], m[2]]));

let planXml = '';
for (let i = 0; i < hours; i++) {
  const s = berlin(new Date(windowStart.getTime() + i * 3600_000));
  planXml += await db(`/plan/${args.eva}/${s.y.slice(2)}${s.m}${s.d}/${s.H}`);
  await sleep(1200);
}
const fchgXml = await db(`/fchg/${args.eva}`);

const changes = new Map();
for (const m of fchgXml.matchAll(/<s id="([^"]+)"[^>]*>([\s\S]*?)<\/s>/g)) {
  changes.set(m[1], { dp: attrs(m[2].match(/<dp\b[^>]*>/)?.[0]), msgs: (m[2].match(/<m\b/g) ?? []).length });
}
const dbDeps = [];
for (const m of planXml.matchAll(/<s id="([^"]+)">([\s\S]*?)<\/s>/g)) {
  const dpTag = m[2].match(/<dp\b[^>]*>/)?.[0];
  if (!dpTag) continue; // arrival only
  const tl = attrs(m[2].match(/<tl\b[^>]*>/)?.[0]);
  const dp = attrs(dpTag);
  const ch = changes.get(m[1]) ?? { dp: {}, msgs: 0 };
  const planned = dbTime(dp.pt);
  const actual = dbTime(ch.dp.ct) ?? planned;
  dbDeps.push({
    trainKey: `${tl.c} ${tl.n}`,
    line: dp.l ?? null,
    label: dp.l ? `${tl.c} / ${dp.l}` : `${tl.c} ${tl.n}`,
    planned,
    delayMin: Math.round((actual - planned) / 60000),
    platform: ch.dp.cp ?? dp.pp,
    plannedPlatform: dp.pp,
    cancelled: ch.dp.cs === 'c',
    hasRt: Boolean(ch.dp.ct || ch.dp.cp || ch.dp.cs),
    msgs: ch.msgs,
  });
}
if (dbDeps.length === 0) fail(`DB returned no departures for EVA ${args.eva} (wrong station number? e.g. Berlin Hbf trains are under 8098160, not 8011160)`);

// --- Transitous via the built motis-mcp server ---
const client = new McpTestClient();
let moDeps;
let stopLabel;
try {
  await client.initialize();
  const call = async (name, a) => {
    const r = (await client.callTool(name, a, { timeoutMs: 60000 })).result;
    if (r.isError) fail(`${name}: ${r.content[0].text}`);
    return JSON.parse(r.content[0].text);
  };
  let stopId = args['stop-id'];
  if (!stopId) {
    const found = await call('find_stations', { query: args.query, results: 5 });
    const pick = found.find((s) => s.type === 'station') ?? found[0];
    if (!pick) fail(`find_stations found nothing for "${args.query}"`);
    stopId = pick.id;
    stopLabel = `"${pick.name}" (${stopId})`;
    await sleep(1000);
  } else {
    stopLabel = stopId;
  }
  const all = [];
  const seen = new Set();
  let when = `${b.y}-${b.m}-${b.d}T${b.H}:00${b.offset}`;
  for (let page = 0; page < 6; page++) {
    const r = await call('get_departures', { stopId, when, duration: Math.min(720, hours * 60), results: 100 });
    for (const d of r.departures ?? []) {
      const key = `${d.tripId}|${d.plannedWhen ?? d.when}`;
      if (!seen.has(key)) { seen.add(key); all.push(d); }
    }
    const last = r.departures?.at(-1)?.when;
    if (!r.moreAvailable || !last || new Date(last) >= windowEnd) break;
    when = last;
    await sleep(1000);
  }
  moDeps = all
    .map((d) => ({
      name: (d.line?.name ?? '').replace(/\s+/g, ' ').trim(),
      product: d.line?.product ?? '',
      planned: new Date(d.plannedWhen ?? d.when),
      delayMin: d.delay == null ? null : Math.round(d.delay / 60),
      platform: d.platform,
      cancelled: Boolean(d.cancelled),
    }))
    .filter((d) => d.planned < windowEnd);
} finally {
  await client.close();
}

// --- Match: long-distance by "ICE 1573"; regional by line ("RB68 (15305)" -> "RB68") + planned minute;
//     fallback: same planned minute + same platform among rail products. ---
const isRail = (p) => /national|regional|suburban/i.test(p);
const rows = dbDeps.map((d) => {
  const sameMinute = moDeps.filter((x) => Math.abs(x.planned - d.planned) < 60000);
  const m = sameMinute.find((x) => x.name === d.trainKey)
    ?? sameMinute.find((x) => d.line && x.name.split('(')[0].replace(/\s/g, '') === d.line)
    ?? sameMinute.find((x) => isRail(x.product) && x.platform && (x.platform === d.plannedPlatform || x.platform === d.platform));
  return { d, m };
});

const matched = rows.filter((r) => r.m);
const stats = { sameDelay: 0, diffDelay: 0, moNoRt: 0, samePlatform: 0, diffPlatform: 0, moNoPlatform: 0, cancelDiff: 0 };
for (const { d, m } of matched) {
  if (m.delayMin == null) stats.moNoRt++;
  else if (Math.abs(m.delayMin - d.delayMin) <= 1) stats.sameDelay++;
  else stats.diffDelay++;
  if (!m.platform) stats.moNoPlatform++;
  else if (d.platform) (m.platform === d.platform ? stats.samePlatform++ : stats.diffPlatform++);
  if (m.cancelled !== d.cancelled) stats.cancelDiff++;
}

console.log(`Run: ${now.toISOString()} | window ${fmtTime(windowStart)}-${fmtTime(windowEnd)} Europe/Berlin | Node ${process.version}`);
console.log(`DB: EVA ${args.eva}, ${dbDeps.length} departures, ${dbDeps.filter((d) => d.hasRt).length} with realtime info, ${dbDeps.filter((d) => d.msgs).length} with messages`);
console.log(`Transitous: ${stopLabel}, ${moDeps.length} departures in window (all modes), ${moDeps.filter((d) => d.delayMin != null).length} with delay value`);
console.log(`Matched DB departures: ${matched.length} of ${dbDeps.length}`);
console.log(`Delay (±1 min): same ${stats.sameDelay}, different ${stats.diffDelay}, no Transitous realtime value ${stats.moNoRt}`);
console.log(`Platform: same ${stats.samePlatform}, different ${stats.diffPlatform}, missing in Transitous ${stats.moNoPlatform}; cancellation status differs: ${stats.cancelDiff}`);
console.log('\nDifferences and notable rows:');
for (const { d, m } of rows) {
  const notable = !m || m.delayMin == null || Math.abs(m.delayMin - d.delayMin) > 1
    || (m.platform && d.platform && m.platform !== d.platform) || m.cancelled !== d.cancelled || d.delayMin >= 5;
  if (!notable) continue;
  const dbSide = `DB: ${d.delayMin >= 0 ? '+' : ''}${d.delayMin} pl.${d.platform}${d.cancelled ? ' CANCELLED' : ''}${d.msgs ? ` (${d.msgs} msg)` : ''}`;
  const moSide = m
    ? `Transitous: ${m.name} ${m.delayMin == null ? 'no RT' : (m.delayMin >= 0 ? '+' : '') + m.delayMin} pl.${m.platform ?? '-'}${m.cancelled ? ' CANCELLED' : ''}`
    : 'Transitous: NOT FOUND';
  console.log(`  ${fmtTime(d.planned)} ${d.label.padEnd(16)} ${dbSide} | ${moSide}`);
}
