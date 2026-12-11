import { useCallback } from 'react';
import { useFocusEffect } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { businessAccess, type BusinessAccess } from './access';
import { branchActivity, companySells, scheduledActivity, type Activity } from './activity';
import { api } from './api-client';
import { useBranch } from './branch';
import { qk } from './query-keys';

/**
 * What the shop is entitled to (Milestone K).
 *
 * Every figure here is **calculated by the server**. Nothing in this file
 * derives a state, a remaining grace, a seat count or whether writes are
 * allowed: a client that decides its own entitlement is a client that can be
 * made to decide wrongly, and the server would refuse it anyway.
 */

export type EntitlementState =
  | 'pending'
  | 'active'
  | 'grace'
  | 'expired'
  | 'complimentary'
  | 'suspended'
  | 'cancelled'
  /** Refused at registration. Not "ended": nothing was ever granted. */
  | 'rejected'
  /** Eligible for its one free trial, which has not started (0095). Closed, like `pending` — never "ended". */
  | 'trial_available'
  /** The free trial runs: writes, like a paid month, until the server's `trial.endsAt`. */
  | 'trial_active'
  /** The free trial ended and nothing paid followed: read-only, with no grace. */
  | 'trial_expired';

/** Where an administrator has put the subscription. Distinct from the state. */
export type SubscriptionStatus =
  | 'pending_activation'
  | 'activated'
  | 'suspended'
  | 'cancelled'
  | 'rejected';

/**
 * One store's line of the entitlement: its seats, and — the one thing the phone
 * reads off it (D156) — what the branch is subscribed to do. `activity` is
 * absent on a server older than the activity, which reads as `electronics`.
 */
export interface BranchSeat {
  branchId: string;
  name: string;
  activity?: Activity;
  /** A downgrade waiting for the next renewal; informational. */
  activityNext?: Activity | null;
  seatsUsed: number;
  paidSeats: number;
  grantedSeats?: number;
  includedSeats: number;
  seatLimit: number;
  seatsAvailable: number;
  overLimit: boolean;
}

export interface ComplimentaryView {
  status: 'none' | 'indefinite' | 'active' | 'superseded' | 'ended';
  until: string | null;
  paidUntil: string | null;
}

/**
 * The one 7-day free trial, as the server tells it (0095). Rendered, never
 * recomputed: no hours divided into days, no duration added to a date. Its
 * instants are UTC, all three null while it is only available; `timeZone` is
 * the business's configured zone, the one they are shown in.
 */
export interface TrialView {
  status: 'available' | 'active' | 'expired';
  durationHours: number;
  durationDays: number;
  claimedAt: string | null;
  startedAt: string | null;
  endsAt: string | null;
  timeZone: string;
  /**
   * The paid period, or the platform grant, approved during the trial: it
   * begins exactly when the trial ends (`startsAt`, UTC, equal to `endsAt`).
   * Null when none is approved — the business then becomes read-only at the
   * end — and while the trial is only available; absent on an older server.
   * Nothing the app says while a trial runs speaks of what follows it, so no
   * words depend on it.
   */
  accessAfterTrial?: { kind: 'paid' | 'granted'; startsAt: string } | null;
}

/**
 * The business's grace after a paid period (0099; the owner's brief of 2026-10-18): 72 hours, at most three times in
 * any rolling 12 months, each decided once by the server and recorded. Rendered, never recomputed: the app counts
 * nothing and adds no hours — `usesRemaining` and `availableAtPeriodEnd` are the server's answers.
 */
export interface GraceView {
  status: 'none' | 'active' | 'ended' | 'unavailable';
  startedAt: string | null;
  endsAt: string | null;
  hoursRemaining: number;
  /** While a paid period runs: whether its end, passing unextended, would open a grace. Null otherwise. */
  availableAtPeriodEnd: boolean | null;
  allowance: number;
  windowMonths: number;
  durationHours: number;
  usesInWindow: number | null;
  usesRemaining: number | null;
  nextUseRestoredAt: string | null;
}

/** 0132 (docs/122): one store's own access — its state and end, from the server. No price, no payment. */
export interface StoreAccess {
  branchId: string;
  name: string;
  nameAr?: string | null;
  state: 'suspended' | 'locked' | 'complimentary' | 'trial_active' | 'active' | 'grace' | 'trial_expired' | 'expired';
  canWrite: boolean;
  trialEndsAt: string | null;
  paidUntil: string | null;
  complimentaryUntil: string | null;
  graceEndsAt: string | null;
  /** 0140: access from an Apple Sandbox purchase (App Review); never paid time. Absent from older servers. */
  sandboxUntil?: string | null;
  /** 0139: what the store does — the App Store product that renews it. Absent from older servers. */
  activity?: 'electronics' | 'money_agent' | 'both';
  /** 0143 (D5): paid ranges from now, split around Apple refund gaps. Absent from older servers. */
  paidCoverage?: Array<{ startsAt: string; endsAt: string }>;
}

export interface Entitlement {
  /** 0132: each store this person may see — an Owner every store, anyone else their own. Absent from older servers. */
  branches?: StoreAccess[];
  state: EntitlementState;
  periodEnd: string | null;
  graceEnd: string | null;
  daysRemaining: number | null;
  graceHoursRemaining: number;
  subscribedBranchCount: number;
  activeBranchCount: number;
  includedSeats: number;
  additionalSeats: number;
  seatLimit: number;
  seatsUsed: number;
  overLimit: boolean;
  canRead: boolean;
  canWrite: boolean;
  isComplimentary: boolean;
  status: SubscriptionStatus;
  calculatedAt: string;
  /**
   * The platform grant, as the server reads it: running (`active`, with its end),
   * without an end (`indefinite`), overtaken by a later paid period (`superseded`)
   * or over. Absent on an older server.
   */
  complimentary?: ComplimentaryView;
  /** Per store, with each branch's activity (D156). Absent on an older server. */
  seatsByStore?: BranchSeat[];
  /** The free trial, when there is one to tell (0095). Absent on an older server. */
  trial?: TrialView | null;
  /** The grace and its allowance (0099). Absent on an older server. */
  grace?: GraceView;
  /** The business's configured zone: the grace's deadline is shown on its clock. Absent on an older server. */
  timeZone?: string;
}

/** `enabled` lets the root gate ask only once there is a session to ask for. */
export function useEntitlement(enabled = true) {
  return useQuery({
    queryKey: qk.entitlement(),
    queryFn: () => api.get<Entitlement>('/entitlement'),
    enabled,
    // Checked often enough that a lapse is noticed within a shift, and cached
    // long enough that it is not asked on every screen change.
    staleTime: 5 * 60_000,
  });
}

/**
 * The entitlement for a screen whose whole point is the current access (Store access, Plans): read again every time
 * the screen comes into view, whatever the cache's age. A payment confirmed on the portal a moment ago must show here
 * on the next visit, not five minutes later (2026-12-11).
 */
export function useFreshEntitlement() {
  const query = useEntitlement();
  const { refetch } = query;
  useFocusEffect(
    useCallback(() => {
      void refetch();
    }, [refetch]),
  );
  return query;
}

/**
 * Whether what we are showing is known to be current.
 *
 * A cached entitlement that could not be re-verified is **stale**, never
 * current. Telling a shop its subscription is fine on the strength of a
 * three-day-old cache is exactly the confident lie this milestone must not
 * tell — and J's offline restrictions continue to apply on top regardless.
 */
export function isStale(query: { data?: Entitlement; isStale: boolean; isError: boolean }): boolean {
  if (!query.data) return true;
  return query.isError || query.isStale;
}

/**
 * What the shop may do right now, for every screen that offers an action
 * (`lib/access.ts`). One cached query behind it, so the tabs agree and nothing
 * is asked twice.
 */
export function useBusinessAccess(): BusinessAccess {
  const query = useEntitlement();
  return businessAccess(query.data, isStale(query));
}

/**
 * What the branch in use is subscribed to do (D156), from the same cached
 * entitlement — `electronics` until the server has said otherwise, so a slow
 * network or an older server leaves today's app exactly as it is. Read again
 * on a branch switch and when the app returns to the foreground, as the
 * permissions are (`hooks/useAuth.tsx`).
 */
export function useBranchActivity(): Activity {
  const branchId = useBranch((s) => s.branchId);
  const query = useEntitlement();
  return branchActivity(query.data, branchId);
}

/** Whether any branch of the company sells electronics — what the company's partner stores belong to (docs/73 §5.1). */
export function useCompanySells(): boolean {
  return companySells(useEntitlement().data);
}

/** A downgrade the Owner scheduled for the branch in use, or null. Said, never acted on. */
export function useScheduledActivity(): Activity | null {
  const branchId = useBranch((s) => s.branchId);
  const query = useEntitlement();
  return scheduledActivity(query.data, branchId);
}
