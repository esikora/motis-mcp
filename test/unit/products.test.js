// Offline tests for the transport kinds in src/products.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEUTSCHLANDTICKET_PRODUCTS, PRODUCT_IDS, productOf, productsOf, transitModes } from '../../dist/products.js';

test('no filter or every product sends the unfiltered default', () => {
  assert.equal(transitModes(undefined), 'TRANSIT');
  assert.equal(transitModes([...PRODUCT_IDS].reverse()), 'TRANSIT');
});

test('the Deutschlandticket set maps to local/regional MOTIS modes only', () => {
  const m = transitModes(DEUTSCHLANDTICKET_PRODUCTS).split(',');
  assert.deepEqual(
    [...m].sort(),
    ['BUS', 'FERRY', 'OTHER', 'REGIONAL_FAST_RAIL', 'REGIONAL_RAIL', 'SUBURBAN', 'SUBWAY', 'TRAM'].sort(),
  );
  for (const excluded of ['HIGHSPEED_RAIL', 'LONG_DISTANCE', 'NIGHT_RAIL', 'COACH', 'ODM']) {
    assert.ok(!m.includes(excluded), excluded);
  }
});

test('coaches are separate from local buses', () => {
  assert.equal(transitModes(['coach']), 'COACH');
  assert.equal(transitModes(['bus']), 'BUS');
  assert.deepEqual(productOf('COACH'), { product: 'coach', mode: 'bus' });
  assert.deepEqual(productOf('BUS'), { product: 'bus', mode: 'bus' });
});

test('lines: MOTIS modes to products and FPTF modes; unknown modes have none', () => {
  assert.deepEqual(productOf('HIGHSPEED_RAIL'), { product: 'nationalExpress', mode: 'train' });
  assert.deepEqual(productOf('NIGHT_RAIL'), { product: 'national', mode: 'train' });
  assert.deepEqual(productOf('REGIONAL_FAST_RAIL'), { product: 'regional', mode: 'train' });
  assert.deepEqual(productOf('FERRY'), { product: 'ferry', mode: 'watercraft' });
  assert.deepEqual(productOf('ODM'), { product: 'taxi', mode: 'taxi' });
  assert.equal(productOf('AIRPLANE'), undefined);
  assert.equal(productOf(undefined), undefined);
});

test('stations: served products from MOTIS modes, in display order, without duplicates', () => {
  assert.deepEqual(productsOf(['BUS', 'LONG_DISTANCE', 'NIGHT_RAIL', 'RIDE_SHARING', 'HIGHSPEED_RAIL']), ['nationalExpress', 'national', 'bus']);
  assert.deepEqual(productsOf([]), []);
  assert.equal(productsOf(undefined), undefined);
});
