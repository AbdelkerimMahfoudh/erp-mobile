import type { SeatOffer, SeatOffers } from './api';

/**
 * What the Plans screen says about extra seats for one store (D3, settled 2026-12-09). The server decides
 * eligibility (`apple-seat-terms.ts`) and refuses anything else; this only words it. Dates are ISO strings,
 * formatted by the screen.
 *
 * - Each duration shows its exact start and end before anything is bought.
 * - A duration whose term the store's paid coverage does not contain is shown disabled, with the reason:
 *   the Owner must renew the store first.
 */
export type SeatLine =
  | { kind: 'buy'; months: SeatOffer['months']; startsAt: string; endsAt: string }
  | { kind: 'renew_first'; months: SeatOffer['months']; startsAt: string; endsAt: string; paidUntil: string | null };

export function seatLines(view: SeatOffers | undefined): SeatLine[] {
  if (!view?.available) return [];
  return view.offers.map((o) =>
    o.eligible
      ? { kind: 'buy', months: o.months, startsAt: o.startsAt, endsAt: o.endsAt }
      : { kind: 'renew_first', months: o.months, startsAt: o.startsAt, endsAt: o.endsAt, paidUntil: view.paidUntil },
  );
}

/** True when no duration fits: the section shows one "renew the store first" notice. */
export function needsRenewalFirst(lines: SeatLine[]): boolean {
  return lines.length > 0 && lines.every((l) => l.kind === 'renew_first');
}
