import { formatDate } from '../format';
import type { TranslationKey } from '../i18n';
import type { OfferMonths } from './products';

/** What is being bought: a store that exists, or a store added in the app and still waiting for its first months. */
export interface PlanTarget {
  kind: 'store' | 'request';
  id: string;
  name: string;
  /** The date its current access runs to (paid, trial or grant), from the server; null when nothing runs. */
  until: string | null;
}

/**
 * The sentence shown before Apple's sheet: what the store already has and where the new months go. Mirrors the
 * server's rule (docs/122 §5): months bought while a store runs start at its current end; otherwise they start now.
 */
export function planLine(target: PlanTarget, months: OfferMonths): { key: TranslationKey; params: Record<string, string | number> } {
  if (target.kind === 'request') return { key: 'plans.confirm.opens', params: { months } };
  if (target.until) return { key: 'plans.confirm.after', params: { months, date: formatDate(target.until) } };
  return { key: 'plans.confirm.now', params: { months } };
}

/** The date the store would run to after buying these months, by the same rule: from its current end, else from now. */
export function endAfter(target: PlanTarget, months: OfferMonths, now: Date = new Date()): Date {
  const from = target.until && Date.parse(target.until) > now.getTime() ? new Date(target.until) : new Date(now);
  const end = new Date(from);
  end.setMonth(end.getMonth() + months);
  return end;
}