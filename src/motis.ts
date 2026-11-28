// Thin request layer over the generated MOTIS API client (@motis-project/motis-client).
//
// It only sends requests: base URL, User-Agent, a real request timeout, and errors turned
// into `Error`s with the HTTP status. Parsing and compaction happen in src/compact.ts.
// Endpoint and parameter choices are documented in docs/motis-api.md and
// docs/backend-behaviour.md.

import { geocode, plan, stopInfo, stoptimes, trip } from '@motis-project/motis-client';

export type Query = Record<string, string | number | boolean | undefined>;

export class BackendError extends Error {
  constructor(message: string, readonly status?: number) {
    super(status ? `${message} (HTTP ${status})` : message);
    this.name = 'BackendError';
  }
}

type Endpoint = (options: {
  baseUrl: string;
  headers: Record<string, string>;
  query: never;
  signal?: AbortSignal;
  throwOnError: false;
}) => Promise<{ data?: unknown; error?: unknown; response?: Response }>;

function describe(error: unknown, response?: Response): string {
  if (error && typeof error === 'object' && 'error' in error && typeof error.error === 'string') {
    return error.error; // MOTIS error body: {"error": "unknown feed id \"...\""}
  }
  if (typeof error === 'string' && error) return error;
  if (error !== undefined && error !== null && error !== '') return JSON.stringify(error);
  return response?.statusText || 'request failed';
}

export function createMotis({ baseUrl, userAgent, timeoutMs }: { baseUrl: string; userAgent: string; timeoutMs: number }) {
  const headers = { 'User-Agent': userAgent };

  async function call<T>(endpoint: unknown, query: Query): Promise<T> {
    // Arrays are passed as comma-separated strings by the callers: the generated client
    // would send them as repeated parameters (`mode=BUS&mode=TRAM`).
    const { data, error, response } = await (endpoint as Endpoint)({
      baseUrl,
      headers,
      query: query as never,
      // Aborts the request itself; run() in src/index.ts reports the timeout to the agent.
      signal: AbortSignal.timeout(timeoutMs),
      throwOnError: false,
    });
    if (error !== undefined || (response && !response.ok)) {
      throw new BackendError(`Backend error: ${describe(error, response)}`, response?.status);
    }
    return data as T;
  }

  return {
    geocode: <T>(q: Query) => call<T>(geocode, q),
    stop: <T>(q: Query) => call<T>(stopInfo, q),
    stoptimes: <T>(q: Query) => call<T>(stoptimes, q),
    plan: <T>(q: Query) => call<T>(plan, q),
    trip: <T>(q: Query) => call<T>(trip, q),
  };
}

export type Motis = ReturnType<typeof createMotis>;
