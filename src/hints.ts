// Situational hints for agents, returned with a tool result only when they apply.
//
// Advice that matters in a minority of calls (an empty board, a bike search without results,
// a fuzzy station match, stops outside German time) lives here instead of in the tool
// descriptions, which every MCP client loads in every session. See
// docs/result-hints-concept.md; the list of hints and their triggers is in
// docs/backend-behaviour.md > "Result hints".
//
// Pure functions over the compact results and the tool arguments - unit-tested offline in
// test/unit/hints.test.js.

import { DEUTSCHLANDTICKET_PRODUCTS } from './products.js';

// The compact results are loosely shaped JSON.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Raw = any;

const HOME_ZONE = 'Europe/Berlin';

/** Every distinct `tz` value anywhere in a compact result. */
export function zones(value: unknown, found = new Set<string>()): Set<string> {
  if (Array.isArray(value)) {
    for (const v of value) zones(v, found);
  } else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      if (k === 'tz' && typeof v === 'string') found.add(v);
      else zones(v, found);
    }
  }
  return found;
}

/** Presentation rule, only when some stop is outside German time. */
export function zoneHints(result: unknown): string[] {
  const foreign = [...zones(result)].filter((z) => z !== HOME_ZONE);
  if (foreign.length === 0) return [];
  return [
    `Some stops are outside German time (${foreign.slice(0, 3).join(', ')}). Times are ` +
      "station-local: present them as such, and mention the zone if it differs from the user's " +
      'or the journey crosses zones.',
  ];
}

// "Hbf" and "Hauptbahnhof" etc. are the same word for matching purposes.
const ALIASES: Record<string, string> = { hauptbahnhof: 'hbf', bahnhof: 'bf', bhf: 'bf' };

function tokens(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((t) => t.length >= 2)
    .map((t) => ALIASES[t] ?? t);
}

export function stationHints(query: string, results: Raw[]): string[] {
  const hints: string[] = [];
  if (!Array.isArray(results) || results.length === 0) {
    return [
      'No stops found. Try another spelling, the town name alone, or the name without ' +
        'additions such as "Hbf".',
    ];
  }
  const top = tokens(String(results[0]?.name ?? ''));
  const missing = tokens(query).filter((t) => !top.some((w) => w.startsWith(t) || t.startsWith(w)));
  if (missing.length > 0) {
    hints.push(
      `The top result's name ("${results[0]?.name}") does not contain every word of the query, ` +
        'so it may be a sub-entity (e.g. an entrance) or a minor stop in that town. Check the ' +
        'names (and `products`) before picking one.',
    );
  }
  const names = results.map((r) => String(r?.name ?? '').toLowerCase());
  if (new Set(names).size < names.length) {
    hints.push(
      'Several results share a name: usually the same station from different data feeds. Any ' +
        'of their ids works; compare names and coordinates, not ids, to tell stations apart.',
    );
  }
  return hints;
}

const FEW_BOARD_ENTRIES = 3;
const MAX_DURATION = 720;

export function boardHints(board: Raw, field: string, args: { duration?: number }): string[] {
  const hints: string[] = [];
  const entries: Raw[] = board?.[field] ?? [];
  if (board?.moreAvailable) {
    hints.push(
      'The window holds more entries: raise `results` (max 100), or page by calling again with ' +
        '`when` set to the last entry\'s `when` - the next page repeats that minute, so skip ' +
        'entries whose `tripId` you already have.',
    );
  } else if (entries.length < FEW_BOARD_ENTRIES && (args.duration ?? 30) < MAX_DURATION) {
    hints.push(
      `Only ${entries.length} entr${entries.length === 1 ? 'y' : 'ies'} in the window, typical ` +
        'for small stops or late hours: raise `duration` (max 720 minutes) to see more.',
    );
  }
  return [...hints, ...zoneHints(board)];
}

type JourneyArgs = {
  products?: readonly string[];
  maxTransfers?: number;
  via?: string | readonly string[];
  bike?: boolean;
  wheelchair?: boolean;
};

const sameSet = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((x) => b.includes(x));

export function journeyHints(result: Raw, args: JourneyArgs): string[] {
  const hints: string[] = [];
  const found = (result?.journeys ?? []).length > 0;

  if (!found) {
    if (args.bike) {
      hints.push(
        'No journeys with confirmed bike carriage on every vehicle. Bike data is patchy (e.g. ' +
          'the Berlin S-Bahn has it, many long-distance and regional trains have none). Tell the ' +
          'user, offer to search without `bike`, and suggest checking bike rules and reservations ' +
          'with the operator.',
      );
    }
    if (args.maxTransfers !== undefined) {
      hints.push('No journeys within `maxTransfers`: raise or drop it.');
    }
    if (args.products) {
      hints.push('The `products` filter may be too strict for this route: try more kinds of transport.');
    }
    return hints;
  }

  if (args.products && sameSet(args.products, DEUTSCHLANDTICKET_PRODUCTS)) {
    hints.push(
      'Deutschlandticket filter: an approximation. It excludes all long-distance trains, including ' +
        'the few IC sections where the ticket is accepted, cannot tell tariff exceptions (e.g. some ' +
        "private or tourist lines), and doesn't apply outside Germany.",
    );
  }
  if (args.via) {
    hints.push(
      'Via stops are not marked in the legs: the stay at one is the gap between the leg arriving ' +
        'there and the next leg.',
    );
  }
  if (args.wheelchair) {
    hints.push(
      'Wheelchair routing covers only the walking parts. A leg without `wheelchairAccessible: true` ' +
        'has no confirmed accessibility in the data (unknown or not accessible): tell the user to ' +
        'confirm it with the operator, and consider `minTransferTime` (step-free changes take longer).',
    );
  }
  return [...hints, ...zoneHints(result)];
}
