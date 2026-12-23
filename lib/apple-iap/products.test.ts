import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { allStoreProductIds, storeProductId, storeProductIds } from './products.ts';

test('nine store products: three activities, each for 1, 3 or 12 months', () => {
  const ids = allStoreProductIds();
  assert.equal(ids.length, 9);
  assert.equal(new Set(ids).size, 9);
  assert.deepEqual(storeProductIds('money_agent'), ['mr.tsxmr.dukanerp.store.agent.1m', 'mr.tsxmr.dukanerp.store.agent.3m', 'mr.tsxmr.dukanerp.store.agent.12m']);
  assert.equal(storeProductId('both', 12), 'mr.tsxmr.dukanerp.store.both.12m');
});

test('only store products are known to the app: no seat, nothing kept for later', () => {
  const src = readFileSync(new URL('./products.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /dukanerp\.seat/);
  assert.ok(allStoreProductIds().every((id) => id.startsWith('mr.tsxmr.dukanerp.store.')));
});

test('the same IDs as the server’s catalogue (erp-backend src/billing/apple-products.ts), when it is checked out beside', () => {
  let server: string;
  try {
    server = readFileSync(new URL('../../../backend/src/billing/apple-products.ts', import.meta.url), 'utf8');
  } catch {
    return; // Not checked out here: nothing to compare.
  }
  assert.match(server, /APPLE_PRODUCT_PREFIX = 'mr\.tsxmr\.dukanerp'/);
  assert.match(server, /electronics: 'electronics', money_agent: 'agent', both: 'both'/);
});
