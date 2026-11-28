// Transport kinds ("products") and their MOTIS modes: the `products` filter of plan_journey
// and the boards, the `product` of each line, and the `products` of a station.
//
// The ids follow the product names of FPTF (Friendly Public Transport Format), with two
// deliberate choices:
// - Long-distance coaches (MOTIS `COACH`, e.g. FlixBus) are their own `coach` kind, separate
//   from `bus`, so "local buses only" is possible.
// - MOTIS has deprecated `REGIONAL_FAST_RAIL` (it uses `REGIONAL_RAIL` for all regional
//   trains), so there is no separate "regional express" kind; `regional` covers both.
//
// Pure functions, unit-tested offline in test/unit/products.test.js.

/** Product ids agents can pass, in a sensible display order. */
export const PRODUCT_IDS = [
  'nationalExpress',
  'national',
  'regional',
  'suburban',
  'subway',
  'tram',
  'bus',
  'coach',
  'ferry',
  'taxi',
] as const;

export type ProductId = (typeof PRODUCT_IDS)[number];

/** MOTIS transit modes per product (the first one is the main mode). */
export const PRODUCT_MODES: Record<ProductId, readonly string[]> = {
  nationalExpress: ['HIGHSPEED_RAIL'],
  national: ['LONG_DISTANCE', 'NIGHT_RAIL'],
  regional: ['REGIONAL_RAIL', 'REGIONAL_FAST_RAIL', 'OTHER'],
  suburban: ['SUBURBAN'],
  subway: ['SUBWAY'],
  tram: ['TRAM'],
  bus: ['BUS'],
  coach: ['COACH'],
  ferry: ['FERRY'],
  taxi: ['ODM'],
};

/** FPTF `mode` of a line per product. */
const LINE_MODE: Record<ProductId, string> = {
  nationalExpress: 'train',
  national: 'train',
  regional: 'train',
  suburban: 'train',
  subway: 'train',
  tram: 'train',
  bus: 'bus',
  coach: 'bus',
  ferry: 'watercraft',
  taxi: 'taxi',
};

const PRODUCT_BY_MODE = new Map<string, ProductId>(
  PRODUCT_IDS.flatMap((id) => PRODUCT_MODES[id].map((m) => [m, id] as [string, ProductId])),
);

/** Short explanation of each id, used in the tool descriptions. */
export const PRODUCTS_NOTE =
  '`nationalExpress` (high-speed trains: ICE, TGV, Eurostar), `national` (other long-distance ' +
  'trains: IC/EC, FlixTrain, night trains), `regional` (regional trains: RE, RB, IRE), ' +
  '`suburban` (S-Bahn, RER), `subway` (U-Bahn, metro), `tram`, `bus` (local buses), `coach` ' +
  '(long-distance buses, e.g. FlixBus), `ferry`, `taxi` (on-demand services).';

/** Local/regional transport: approximates where the Deutschlandticket is valid. */
export const DEUTSCHLANDTICKET_PRODUCTS = ['regional', 'suburban', 'subway', 'tram', 'bus', 'ferry'] as const;

/** Deutschlandticket recipe for the tool descriptions (caveats come as a result hint). */
export const DEUTSCHLANDTICKET_NOTE =
  'For the Deutschlandticket (or other local/regional-transport tickets) pass ' +
  `${JSON.stringify(DEUTSCHLANDTICKET_PRODUCTS).replace(/,/g, ', ')} (an approximation).`;

/**
 * The MOTIS mode filter for a selection of products, as one comma-separated value:
 * `TRANSIT` (everything) when nothing or every product is selected.
 */
export function transitModes(selected?: readonly string[]): string {
  const wanted = new Set(selected ?? PRODUCT_IDS);
  if (PRODUCT_IDS.every((id) => wanted.has(id))) return 'TRANSIT';
  return PRODUCT_IDS.filter((id) => wanted.has(id)).flatMap((id) => PRODUCT_MODES[id]).join(',');
}

/** Product and FPTF mode of a MOTIS transit mode, or nothing for modes without a product. */
export function productOf(mode: unknown): { product: ProductId; mode: string } | undefined {
  const product = typeof mode === 'string' ? PRODUCT_BY_MODE.get(mode) : undefined;
  return product ? { product, mode: LINE_MODE[product] } : undefined;
}

/** The products served at a stop, from its MOTIS `modes`, in display order. */
export function productsOf(modes: unknown): ProductId[] | undefined {
  if (!Array.isArray(modes)) return undefined;
  const served = new Set(modes.map((m) => PRODUCT_BY_MODE.get(String(m))).filter(Boolean));
  return PRODUCT_IDS.filter((id) => served.has(id));
}
