/**
 * D5 (0143; docs/130): a store's paid time can be split by an Apple refund — paid, then a gap, then paid again. The
 * Owner is shown each paid range and each uncovered range in between, never one "active until" across a gap.
 */
export interface Range {
  startsAt: string;
  endsAt: string;
}

export type CoverageLine = { kind: 'paid'; startsAt: string; endsAt: string } | { kind: 'uncovered'; startsAt: string; endsAt: string };

/** Null when coverage is one continuous range starting now (the plain "until" line applies); else every range in order. */
export function splitCoverage(paidCoverage: Range[] | undefined, now: number): CoverageLine[] | null {
  const runs = (paidCoverage ?? []).filter((r) => Date.parse(r.endsAt) > now);
  if (runs.length === 0) return null;
  if (runs.length === 1 && Date.parse(runs[0].startsAt) <= now) return null;
  const out: CoverageLine[] = [];
  let cursor = new Date(now).toISOString();
  for (const r of runs) {
    if (Date.parse(r.startsAt) > Date.parse(cursor)) out.push({ kind: 'uncovered', startsAt: cursor, endsAt: r.startsAt });
    out.push({ kind: 'paid', startsAt: r.startsAt, endsAt: r.endsAt });
    cursor = r.endsAt;
  }
  return out;
}
