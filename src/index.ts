import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import {
  compactBoard,
  compactJourneys,
  compactLocations,
  compactStop,
  compactTrip,
} from './compact.js';
import { createMotis, type Query } from './motis.js';
import {
  DEUTSCHLANDTICKET_NOTE,
  PRODUCT_IDS,
  PRODUCTS_NOTE,
  transitModes,
} from './products.js';
import { boardHints, journeyHints, stationHints, zoneHints } from './hints.js';
import { attributionHint, readVersions, serverInstructions, startupLine, type About } from './about.js';

// The build version (dist/build-info.json, docs/releases.md) and the installed MOTIS client,
// read once at runtime. With the backend they are what the server reports about itself
// (src/about.ts): server info, server instructions and the startup line, from one source.
const { version, motisClientVersion } = readVersions();

// The MCP stdio transport writes JSON-RPC via process.stdout.write directly, never
// via console.log - so redirecting console.log to stderr here is always safe and
// guards against dependencies that stray-write to stdout and would otherwise
// corrupt the JSON-RPC stream.
console.log = console.error;

// All diagnostics go to stderr - stdout is reserved for JSON-RPC (MCP stdio transport).
const log = (...args: unknown[]) => console.error('[motis-mcp]', ...args);

const baseUrl = process.env.MOTIS_BASE_URL || 'https://api.transitous.org';

// Upper bound for a single backend call. The public instance can hang, which would otherwise
// leave the agent waiting on the host's own (often multi-minute) timeout without any
// actionable error.
const DEFAULT_TIMEOUT_MS = 20_000;
const timeoutMs = Number(process.env.MOTIS_TIMEOUT_MS) > 0
  ? Number(process.env.MOTIS_TIMEOUT_MS)
  : DEFAULT_TIMEOUT_MS;

const about: About = { version, motisClientVersion, baseUrl };

// Per transitous.org's usage policy (https://transitous.org/api/, checked 2026-11-28), the
// User-Agent must name the application and its version and give a way of contact - this
// points at the project repo.
const motis = createMotis({
  baseUrl,
  userAgent: `motis-mcp/${version} (+https://github.com/esikora/motis-mcp)`,
  // The request is aborted shortly after run() has already reported the timeout.
  timeoutMs: timeoutMs + 1000,
});

// The instructions reach the model at connect: once per session it tells the user the versions
// and the data attribution (Transitous usage policy), from the same source as the startup line.
const server = new McpServer({ name: 'motis-mcp', version }, { instructions: serverInstructions(about) });

type ToolResult = {
  content: Array<{ type: 'text'; text: string }>;
  isError?: boolean;
};

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`Backend did not respond within ${ms / 1000}s - it may be overloaded or down; try again later.`)),
      ms,
    );
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Runs a tool call with the timeout and error handling. `hints` (src/hints.ts) may add
 * situational advice for the agent; it goes into a second text block after the JSON, so the
 * JSON itself keeps the same shape with or without hints.
 */
async function run<T>(fn: () => Promise<T>, hints?: (result: T) => string[]): Promise<ToolResult> {
  try {
    const result = await withTimeout(fn(), timeoutMs);
    const content: ToolResult['content'] = [{ type: 'text', text: JSON.stringify(result) }];
    // Situational hints, then always the attribution line, so every client shows the model
    // where the data comes from - not all of them pass the instructions on.
    const notes = [...(hints?.(result) ?? []), attributionHint(about)];
    content.push({ type: 'text', text: `Hints:\n${notes.map((n) => `- ${n}`).join('\n')}` });
    return { content };
  } catch (err) {
    // src/motis.ts turns backend errors into Errors with the MOTIS message and HTTP status.
    const text = err instanceof Error ? err.message : String(err);
    log('tool error:', text);
    return { content: [{ type: 'text', text }], isError: true };
  }
}

/** A MOTIS `stoptimes` board request (departures or arrivals) and its compaction. */
async function board(kind: 'departure' | 'arrival', args: { stopId: string; when?: string; duration?: number; results?: number; products?: string[] }) {
  const limit = args.results ?? BOARD_RESULTS_DEFAULT;
  const raw = await motis.stoptimes<{ stopTimes?: unknown[] }>({
    stopId: args.stopId,
    time: (args.when ? new Date(args.when) : new Date()).toISOString(),
    window: (args.duration ?? 30) * 60,
    arriveBy: kind === 'arrival',
    direction: 'LATER',
    // Related stops of the same hub (S-Bahn, U-Bahn, bus stops).
    radius: 300,
    mode: transitModes(args.products),
    // Alerts (disruption notices) come per entry; compactBoard lists each one once.
  });
  const stopTimes = raw?.stopTimes ?? [];
  // The board keeps `limit` entries; more in the window → `moreAvailable` for the agent.
  const board = compactBoard({ ...raw, stopTimes: stopTimes.slice(0, limit) }, kind);
  return stopTimes.length > limit ? { ...board, moreAvailable: true } : board;
}

// Every tool is a pure lookup against an external, changing data source.
const annotations = { readOnlyHint: true, openWorldHint: true } as const;

// Requires an explicit offset: without one, `new Date()` would silently interpret the
// time in the time zone of whatever machine runs this server.
const isoDateTime = z
  .string()
  .refine(
    (v) =>
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/i.test(v) &&
      !Number.isNaN(Date.parse(v)),
    { message: 'Must be an ISO 8601 datetime with an explicit UTC offset, e.g. 2026-11-14T08:00+01:00 or 2026-11-14T07:00Z.' },
  );

// Tool definitions are loaded by MCP clients in every session, so they hold only what is
// needed to call a tool correctly; situational advice comes as result hints (src/hints.ts).
// Each tool stays self-contained, because some clients load definitions one at a time.

// What every result holds, so the model knows the hints block is intended server output (it
// would otherwise meet advice inside a tool result unannounced). In every tool, like TIME_NOTE.
const RESULT_NOTE = 'Results: JSON, then "Hints:" (situational advice; attribution, credit once).';

// Times are converted to each station's own zone in src/compact.ts - see
// docs/backend-behaviour.md > "Time zones".
const TIME_NOTE =
  "Times are ISO 8601 in each station's local time with its UTC offset; stops carry their " +
  'IANA `tz` (none = German time). Delays in seconds (positive = late). Planned values equal ' +
  'to realtime ones and empty fields are omitted.';

const OFFSET_HINT =
  "Use the UTC offset valid at the station's location on that date (Germany: +01:00 in " +
  'winter, +02:00 in summer).';

const ID_PARAM = 'Stop/station id from find_stations - not a name.';

const productsParam = (what: string, full: boolean) =>
  z.array(z.enum(PRODUCT_IDS)).min(1).optional().describe(
    `Only ${what} using these kinds of transport (default: all).` +
      (full
        ? ` Ids: ${PRODUCTS_NOTE} ${DEUTSCHLANDTICKET_NOTE} Rail replacement buses are \`bus\` ` +
          "(often under the train's line name): a filter without `bus` drops them."
        : ' `bus` = local buses, `coach` = long-distance buses, `taxi` = on-demand services.'),
  );

const BOARD_RESULTS_DEFAULT = 20;

const minutes = z.number().int().min(0).max(720);

server.registerTool(
  'find_stations',
  {
    title: 'Find stations',
    description:
      'Search stops/stations by name (e.g. "Berlin Hbf", "Alexanderplatz", a town name). Returns ' +
      'a ranked list of stops only (no addresses or POIs). Call this first: every other tool ' +
      'takes an id, never a name. Ids are opaque; never guess, hardcode or reuse them across ' +
      'sessions. The same station can appear under several ids (one per data feed); any of them ' +
      'works. ' + RESULT_NOTE,
    inputSchema: {
      query: z.string().min(1).describe('Station, stop or town name.'),
      results: z.number().int().min(1).max(20).optional()
        .describe('Maximum number of results (1-20, default 5).'),
    },
    annotations,
  },
  async ({ query, results }) =>
    run(
      async () =>
        compactLocations(
          // Stops only: the geocoder otherwise also returns OSM addresses/POIs (ids like
          // `node/240075411`) that no other tool accepts ("unknown feed id"). Filtering
          // backend-side keeps `results` meaning "this many usable stops".
          ((await motis.geocode<unknown[]>({ text: query, type: 'STOP', numResults: results ?? 5 })) ?? [])
            .slice(0, results ?? 5),
        ),
      // No zone hint: a candidate list has no times, and a loosely matched foreign station
      // (e.g. Wien Hbf for "Potsdam Hbf") would trigger it as noise. Tools with times add it.
      (found) => stationHints(query, found as unknown[]),
    ),
);

server.registerTool(
  'get_stop',
  {
    title: 'Get stop details',
    description:
      'Stop/station details by id: name, coordinates, IANA `tz`, products and the lines serving ' +
      'it by product, as named in the feeds (long-distance names mix line numbers, train numbers ' +
      'and bare products like `ICE`; the boards and plan_journey show the actual trains). Use ' +
      'find_stations first if you only have a name. ' + RESULT_NOTE,
    inputSchema: {
      id: z.string().min(1).describe(ID_PARAM),
    },
    annotations,
  },
  // MOTIS `stop`: the stop's place and all routes serving it (of the stop, its parent and
  // same-named stops).
  async ({ id }) => run(async () => compactStop(await motis.stop({ stopId: id }))),
);

function boardSchema(kind: 'departures' | 'arrivals') {
  return {
    stopId: z.string().min(1).describe(ID_PARAM),
    when: isoDateTime.optional().describe(
      'Start of the time window, ISO 8601 with UTC offset (e.g. 2026-11-14T08:00+01:00); ' +
        `default now. ${OFFSET_HINT}`,
    ),
    duration: z.number().int().min(1).max(720).optional()
      .describe(`Window length in minutes after \`when\` (1-720, default 30).`),
    results: z.number().int().min(1).max(100).optional()
      .describe(
        `Maximum number of ${kind} (1-100, default ${BOARD_RESULTS_DEFAULT}); ` +
          '`moreAvailable: true` in the result means the window holds more.',
      ),
    products: productsParam(kind, false),
  };
}

const boardDescription = (kind: 'departures' | 'arrivals') =>
  `The ${kind === 'departures' ? 'departures' : 'arrivals'} board of a stop/station in a time ` +
  `window: line, ${kind === 'departures' ? 'direction' : 'origin'}, platform, realtime delay and ` +
  `the \`tripId\` of each vehicle run (for get_trip), ordered by ${kind === 'departures' ? 'departure' : 'arrival'} ` +
  "time. Large stations include related stops of the same hub; each entry's `stop` is the exact " +
  'stop/platform. Disruption notices are listed once in `alerts`; entries refer to them by index. ' +
  'Use find_stations first if you only have a name. ' + TIME_NOTE + ' ' + RESULT_NOTE;

server.registerTool(
  'get_departures',
  {
    title: 'Get departures',
    description: boardDescription('departures'),
    inputSchema: boardSchema('departures'),
    annotations,
  },
  async (args) => run(() => board('departure', args), (b) => boardHints(b, 'departures', args)),
);

server.registerTool(
  'get_arrivals',
  {
    title: 'Get arrivals',
    description: boardDescription('arrivals'),
    inputSchema: boardSchema('arrivals'),
    annotations,
  },
  async (args) => run(() => board('arrival', args), (b) => boardHints(b, 'arrivals', args)),
);

server.registerTool(
  'plan_journey',
  {
    title: 'Plan journey',
    description:
      'Plan journeys between two stops/stations given as ids (use find_stations first). Returns ' +
      'up to `results` journeys, each a list of legs (walking or a vehicle) with times, line, ' +
      'platform and a `tripId` for get_trip (legs list no intermediate stops). For later or ' +
      'earlier journeys, call again with the same arguments, but with `departure`/`arrival` ' +
      'replaced by `laterThan`/`earlierThan` set to the returned `laterRef`/`earlierRef`. No ' +
      'ticket or price data. ' + TIME_NOTE + ' ' + RESULT_NOTE,
    inputSchema: {
      from: z.string().min(1).describe(`Origin: ${ID_PARAM}`),
      to: z.string().min(1).describe(`Destination: ${ID_PARAM}`),
      departure: isoDateTime.optional().describe(
        'Depart at or after this time, ISO 8601 with UTC offset (e.g. 2026-11-14T08:00+01:00), ' +
          `local to the origin; default now. ${OFFSET_HINT}`,
      ),
      arrival: isoDateTime.optional().describe(
        `Arrive at or before this time, ISO 8601 with UTC offset, local to the destination. ${OFFSET_HINT}`,
      ),
      laterThan: z.string().min(1).optional().describe('`laterRef` of a previous result: the next later journeys.'),
      earlierThan: z.string().min(1).optional().describe('`earlierRef` of a previous result: earlier journeys.'),
      results: z.number().int().min(1).max(10).optional()
        .describe('Maximum number of journeys (1-10, default 5).'),
      products: productsParam('journeys', true),
      maxTransfers: z.number().int().min(0).max(10).optional().describe(
        'Maximum number of changes between vehicles (0 = direct only; default unlimited).',
      ),
      minTransferTime: z.number().int().min(0).max(60).optional().describe(
        'Minimum minutes per change, e.g. 10 for luggage or reduced mobility (default: the ' +
          "station's own transfer time).",
      ),
      via: z.union([z.string().min(1), z.array(z.string().min(1)).min(1).max(2)]).optional().describe(
        `Stop(s) the journey must pass through, in order: one id or a list of 2. ${ID_PARAM} ` +
          'For more, plan each section.',
      ),
      viaMinimumStay: z.union([minutes, z.array(minutes).min(1).max(2)]).optional().describe(
        'Minimum stay at `via` in minutes, one value per via stop or one for all (requires `via`; ' +
          'default 0 = passing through is enough).',
      ),
      bike: z.boolean().optional().describe(
        'Only journeys on which every vehicle is confirmed to carry bikes; legs then show ' +
          '`bikesAllowed: true` (default false). Vehicles without bike data are left out ' +
          '(coverage is patchy, e.g. many regional and long-distance trains), so a missing ' +
          'connection does not mean bikes are not allowed.',
      ),
      wheelchair: z.boolean().optional().describe(
        'Step-free routing of the walking parts (transfers, first/last mile; default false). ' +
          'Vehicles are not filtered: legs show `wheelchairAccessible: true` where the data ' +
          'confirms it.',
      ),
    },
    annotations,
  },
  async (args) => {
    const { from, to, departure, arrival, laterThan, earlierThan, results, products, maxTransfers, minTransferTime, via, viaMinimumStay, bike, wheelchair } = args;
    return run(
      async () => {
        // One time reference only: MOTIS would take `time` and ignore the rest silently.
        if ([departure, arrival, laterThan, earlierThan].filter(Boolean).length > 1) {
          throw new Error('Set at most one of `departure`, `arrival`, `laterThan` and `earlierThan`.');
        }
        const vias = via === undefined ? [] : [via].flat();
        if (viaMinimumStay !== undefined && vias.length === 0) {
          throw new Error('`viaMinimumStay` requires `via`.');
        }
        const stays = viaMinimumStay === undefined ? [] : [viaMinimumStay].flat();
        if (stays.length > 1 && stays.length !== vias.length) {
          throw new Error('`viaMinimumStay` needs one value per `via` stop, or a single value for all.');
        }
        const count = results ?? 5;
        const query: Query = {
          fromPlace: from,
          toPlace: to,
          time: new Date(departure ?? arrival ?? Date.now()).toISOString(),
          arriveBy: Boolean(arrival),
          // A cursor continues the original search; MOTIS takes the time from it.
          pageCursor: laterThan ?? earlierThan,
          numItineraries: count,
          transitModes: transitModes(products),
          maxTransfers,
          minTransferTime: minTransferTime || undefined,
          // MOTIS lists (up to two), comma-joined like all arrays (src/motis.ts).
          via: vias.join(',') || undefined,
          viaMinimumStay: stays.length ? vias.map((_, i) => stays[i] ?? stays[0]).join(',') : undefined,
          requireBikeTransport: bike || undefined,
          // Wheelchair routing only affects walking (transfers, first/last mile).
          pedestrianProfile: wheelchair ? 'WHEELCHAIR' : 'FOOT',
          // No route geometry or walking instructions: we drop them, and they more than
          // double the response size.
          detailedLegs: false,
        };
        const raw = await motis.plan<{ itineraries?: unknown[] }>(query);
        return compactJourneys({ ...raw, itineraries: (raw?.itineraries ?? []).slice(0, count) });
      },
      (journeys) => journeyHints(journeys, args),
    );
  },
);

server.registerTool(
  'get_trip',
  {
    title: 'Get trip',
    description:
      'Stop-by-stop realtime schedule of one vehicle run on one day: origin and destination, ' +
      'plus every stop in between in `stopovers`, with planned/realtime times, delays and ' +
      'platforms. Covers the whole run, not just the leg the `tripId` came from (an ICE taken ' +
      'from Berlin may start in Hamburg). Use it to check whether a train or bus is on time. A ' +
      'trip id encodes its date: take it from a board or journey of the wanted day, never edit ' +
      'it. ' + TIME_NOTE + ' ' + RESULT_NOTE,
    inputSchema: {
      tripId: z.string().min(1).describe('`tripId` from a plan_journey leg or a board entry.'),
    },
    annotations,
  },
  // MOTIS always returns the intermediate stops; no route geometry needed.
  async ({ tripId }) =>
    run(async () => compactTrip(await motis.trip({ tripId, detailedLegs: false }), tripId), zoneHints),
);

await server.connect(new StdioServerTransport());
log(startupLine(about, timeoutMs));
