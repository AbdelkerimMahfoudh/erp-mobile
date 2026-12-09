import assert from 'node:assert/strict';
import { test } from 'node:test';
import { needsRenewalFirst, seatLines } from './seat-lines.ts';
import { allProductIds, seatProductId } from './products.ts';

const view = (paidUntil: string | null, eligible: [boolean, boolean, boolean], available = true) => ({
  available,
  paidUntil,
  offers: [
    { months: 1 as const, startsAt: '2027-02-10T00:00:00.000Z', endsAt: '2027-03-10T00:00:00.000Z', eligible: eligible[0], reason: eligible[0] ? null : ('store_renewal_required' as const) },
    { months: 3 as const, startsAt: '2027-02-10T00:00:00.000Z', endsAt: '2027-05-10T00:00:00.000Z', eligible: eligible[1], reason: eligible[1] ? null : ('store_renewal_required' as const) },
    { months: 12 as const, startsAt: '2027-02-10T00:00:00.000Z', endsAt: '2028-02-10T00:00:00.000Z', eligible: eligible[2], reason: eligible[2] ? null : ('store_renewal_required' as const) },
  ],
});

test('store paid to 15 Mar, on 10 Feb: 1 month can be bought with its dates; 3 and 12 say renew first', () => {
  const lines = seatLines(view('2027-03-15T00:00:00.000Z', [true, false, false]));
  assert.deepEqual(lines.map((l) => [l.kind, l.months, l.endsAt.slice(0, 10)]), [
    ['buy', 1, '2027-03-10'],
    ['renew_first', 3, '2027-05-10'],
    ['renew_first', 12, '2028-02-10'],
  ]);
  assert.equal(needsRenewalFirst(lines), false);
});

test('no paid coverage: every duration says renew first', () => {
  assert.equal(needsRenewalFirst(seatLines(view(null, [false, false, false]))), true);
});

test('seats not on sale yet: nothing is shown', () => {
  assert.deepEqual(seatLines(view('2027-03-15T00:00:00.000Z', [true, true, true], false)), []);
  assert.deepEqual(seatLines(undefined), []);
});

test('the catalogue loads nine store and three seat products', () => {
  assert.equal(allProductIds().length, 12);
  assert.equal(seatProductId(3), 'mr.tsxmr.dukanerp.seat.3m');
});
