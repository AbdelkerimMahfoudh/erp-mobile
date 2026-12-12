import type { Entitlement, EntitlementState } from './entitlement';

/**
 * What the shop may do right now, read off the server's entitlement (docs/21,
 * 2026-10-05).
 *
 * One decision for every screen, so Home, Money, Stock, Partners and More never
 * disagree: the server's `canRead` and `canWrite` are READ, never derived — no
 * date arithmetic on the phone — and the four modes below are the only words
 * the app has for them. A closed shop (pending, not started, suspended,
 * cancelled, refused) is shown the access screen instead of the app; a
 * read-only one (the period and its grace are over, or its free trial ended)
 * keeps every read, every export and its own account, and is offered no action
 * the server would refuse; grace is the app as usual with one restrained
 * warning carrying the server's deadline; open is the app as usual, a running
 * free trial included. Nothing here names a price, a payment or a way to buy:
 * access is arranged by the organisation, outside the app.
 *
 * Type-only import, so a plain `node` test can load this file.
 */
export type AccessMode = 'unknown' | 'open' | 'grace' | 'read_only' | 'closed';

export interface BusinessAccess {
  readonly mode: AccessMode;
  readonly state: EntitlementState | null;
  /**
   * Whether business writes are offered. Unknown reads as open on purpose: the
   * server refuses anyway, and a slow network must not take the counter away.
   */
  readonly canWrite: boolean;
  readonly canRead: boolean;
  readonly periodEnd: string | null;
  /** The server's exact grace deadline, shown verbatim in the grace warning. */
  readonly graceEnd: string | null;
  /** The business's zone, which that deadline is read in (0099); null from a server too old to name it. */
  readonly timeZone: string | null;
  /** The free trial's end while the business's access is its trial's (`trialEndOf`); null otherwise. */
  readonly trialEnd: TrialEnd | null;
  readonly overLimit: boolean;
  /** Shown as what the phone last knew, never as current. */
  readonly stale: boolean;
}

/** A free trial's end as the server sent it (0095): its UTC instant, and the business's zone to read it in. */
export interface TrialEnd {
  readonly at: string;
  readonly timeZone: string;
}

export function businessAccess(entitlement: Entitlement | undefined, stale = false): BusinessAccess {
  if (!entitlement) {
    return { mode: 'unknown', state: null, canWrite: true, canRead: true, periodEnd: null, graceEnd: null, timeZone: null, trialEnd: null, overLimit: false, stale: true };
  }
  const base = {
    state: entitlement.state,
    periodEnd: entitlement.periodEnd,
    graceEnd: entitlement.graceEnd,
    timeZone: entitlement.timeZone ?? null,
    trialEnd: trialEndOf(entitlement),
    overLimit: entitlement.overLimit,
    stale,
  };
  if (!entitlement.canRead) return { ...base, mode: 'closed', canRead: false, canWrite: false };
  if (!entitlement.canWrite) return { ...base, mode: 'read_only', canRead: true, canWrite: false };
  return { ...base, mode: entitlement.state === 'grace' ? 'grace' : 'open', canRead: true, canWrite: true };
}

/**
 * The end the access screen and the tabs say for a free trial (0095): while it
 * runs, and once it has ended with nothing paid after it — the server's own
 * instant and the business's zone, never a date worked out here. In any other
 * state the trial is not what the business's access is: a business paying
 * after its trial is dated by its paid period, as before.
 */
function trialEndOf(entitlement: Entitlement): TrialEnd | null {
  const trial = entitlement.trial;
  if (!trial?.endsAt) return null;
  if (entitlement.state !== 'trial_active' && entitlement.state !== 'trial_expired') return null;
  // Paid time already queued after the trial (2026-12-11): the business runs to its paid end, not to the trial's. Saying
  // the trial's date beside the server's day count (which runs to the paid end) read "18 Dec 2026 · 371 days left".
  // Both are the server's own toISOString() (see `later`): text order is time order, no clock read here.
  if (entitlement.periodEnd && entitlement.periodEnd > trial.endsAt) return null;
  return { at: trial.endsAt, timeZone: trial.timeZone };
}

export type AccessNoticeKind = 'none' | 'grace' | 'read_only' | 'trial_ended';

/**
 * Whether the tabs say anything at all.
 *
 * An open, comfortably active shop is told nothing — a banner that is always
 * there is a banner nobody reads, and the end date lives on the access screen.
 * Read-only outranks grace. Read-only after a free trial says when the trial
 * ended (`trial_ended`).
 *
 * The staff allowance is never a tab banner (the owner's device test,
 * 2026-10-28): a large warning on every visit to Home or More said nothing the
 * Owner could act on there. The seat rule itself is unchanged and enforced by
 * the server; Team explains it when an action actually meets it
 * (`SEAT_LIMIT_REACHED`), and the access screen still shows the allowance.
 */
export function accessNotice(access: BusinessAccess): AccessNoticeKind {
  if (access.mode === 'read_only') return access.trialEnd ? 'trial_ended' : 'read_only';
  if (access.mode === 'grace') return 'grace';
  return 'none';
}

/**
 * The closed screen's words, from the server's state — never from a date.
 *
 * `unknown` (2026-10-24): no state, or one this build does not know, is said as exactly that — the access could not be
 * read — never as `pending`. A missing or failed answer used to fall back to `pending`, and so masqueraded as a business
 * waiting for somebody, which is untrue twice over: nobody is deciding anything, and the business may well be open.
 */
export type ClosedReason = 'pending' | 'not_started' | 'suspended' | 'rejected' | 'ended' | 'unknown';

export function closedReason(state: EntitlementState | string | null | undefined): ClosedReason {
  // Never activated and nothing granted: what is missing is a subscription or access, not an approval.
  if (state === 'pending') return 'pending';
  // Eligible for its free trial, not started (0095): nothing ever began, so nothing has "ended".
  if (state === 'trial_available') return 'not_started';
  if (state === 'suspended') return 'suspended';
  if (state === 'rejected') return 'rejected';
  if (state === 'expired' || state === 'cancelled' || state === 'trial_expired') return 'ended';
  return 'unknown';
}

/**
 * The date the business's access runs to, for the access screen.
 *
 * While a platform grant runs, the paid period's end is not the answer: the
 * business is open until the LATER of the grant's end and the paid end, and a
 * grant without an end has no date at all (`null` — the screen then says the
 * access is active, without a date). A grant overtaken by a later paid period
 * runs to that period. Only the server's own dates are compared; nothing here
 * decides a state.
 */
export function accessEnd(entitlement: Entitlement | undefined): string | null {
  if (!entitlement) return null;
  const paid = entitlement.periodEnd;
  const grant = entitlement.complimentary;
  if (!grant) return paid;
  if (grant.status === 'indefinite') return null;
  if (grant.status === 'active') return later(paid, grant.until);
  if (grant.status === 'superseded') return later(paid, grant.paidUntil);
  return paid;
}

/** Both are the server's own `toISOString()` (UTC, fixed width), so text order is time order. */
function later(a: string | null, b: string | null): string | null {
  if (!a) return b;
  if (!b) return a;
  return b > a ? b : a;
}

/**
 * Whose words the closed screen uses (D227), from account-level data only: it decides wording and grants nothing. A state
 * that could not be read keeps its own words, and nobody without an active store is told about an Owner's account.
 */
export type ClosedWording = 'owner' | 'acting_owner' | 'no_store' | 'state';

export function closedWording(
  reason: ClosedReason,
  account: { isOwner: boolean; activeStores: number } | undefined,
  actingOwner: unknown,
): ClosedWording {
  if (reason === 'unknown' || !account) return 'state';
  if (account.activeStores === 0) return 'no_store';
  if (account.isOwner) return 'owner';
  return actingOwner ? 'acting_owner' : 'state';
}
