import assert from 'node:assert/strict';
import test from 'node:test';
import { splitCoverage } from './store-coverage.ts';

const now = Date.parse('2031-01-30T00:00:00.000Z');

test('one continuous range from now: the plain "until" line', () => {
  assert.equal(splitCoverage([{ startsAt: '2031-01-30T00:00:00.000Z', endsAt: '2031-06-01T00:00:00.000Z' }], now), null);
  assert.equal(splitCoverage(undefined, now), null);
  assert.equal(splitCoverage([], now), null);
});

test('split by a refund gap: paid, uncovered, paid — never one end across the gap', () => {
  const lines = splitCoverage(
    [
      { startsAt: '2031-01-30T00:00:00.000Z', endsAt: '2031-02-01T00:00:00.000Z' },
      { startsAt: '2031-05-01T00:00:00.000Z', endsAt: '2031-06-01T00:00:00.000Z' },
    ],
    now,
  );
  assert.deepEqual(lines?.map((l) => [l.kind, l.startsAt.slice(0, 10), l.endsAt.slice(0, 10)]), [
    ['paid', '2031-01-30', '2031-02-01'],
    ['uncovered', '2031-02-01', '2031-05-01'],
    ['paid', '2031-05-01', '2031-06-01'],
  ]);
});

test('inside a gap now: uncovered until paid time resumes', () => {
  const lines = splitCoverage([{ startsAt: '2031-05-01T00:00:00.000Z', endsAt: '2031-06-01T00:00:00.000Z' }], now);
  assert.deepEqual(lines?.map((l) => l.kind), ['uncovered', 'paid']);
});
