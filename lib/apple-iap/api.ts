import { api } from '../api-client';

/** The server's answer for one Apple transaction (erp-backend `ApplePurchaseService`). */
export interface TransactionOutcome {
  transactionId?: string;
  status: 'granted' | 'refunded' | 'rejected' | 'not_yours' | 'invalid' | 'error';
  rejectReason?: string | null;
  fresh: boolean;
}

export interface ApplePurchaseRecord {
  transactionId: string;
  productId: string;
  status: 'granted' | 'refunded' | 'rejected';
  rejectReason: string | null;
  purchaseDate: string;
}

export type IntentTarget =
  | { targetKind: 'store'; branchId: string }
  | { targetKind: 'store_request'; requestId: string }
  | { targetKind: 'seat'; branchId: string };

/** One extra-seat duration for one store (D3): its exact dates, and whether the store's paid coverage contains it. */
export interface SeatOffer {
  months: 1 | 3 | 12;
  startsAt: string;
  endsAt: string;
  eligible: boolean;
  reason: 'store_renewal_required' | null;
}

/** A seat purchase Apple charged that has not started (R1): the store's coverage no longer contained its term. */
export interface HeldSeat {
  transactionId: string;
  productId: string;
  months: 1 | 3 | 12;
  purchasedAt: string;
  heldSince: string;
  reason: 'store_coverage_too_short';
  /** The store must be paid at least until then for the seat to start now. */
  requiredPaidUntil: string;
  /** The dates it would run if it started now. */
  wouldRun: { startsAt: string; endsAt: string };
  refundAvailable: boolean;
  /** 30 days held: remind the Owner they can ask Apple for a refund (offered from the start). */
  refundReminder: boolean;
}

export interface SeatOffers {
  /** False until seats are on sale (server `APPLE_SEATS_ENABLED`). */
  available: boolean;
  paidUntil: string | null;
  offers: SeatOffer[];
  /** Held seat purchases, shown whether or not seats are on sale. */
  held?: HeldSeat[];
}

export function seatOffers(branchId: string) {
  return api.get<SeatOffers>(`/billing/apple/seat-offers?branchId=${encodeURIComponent(branchId)}`);
}

/** Reserve a purchase: the token Apple carries back, binding the charge to this business and store. */
export function createIntent(productId: string, target: IntentTarget) {
  return api.post<{ appAccountToken: string; expiresAt: string; seat?: { startsAt: string; endsAt: string } }>('/billing/apple/intents', { productId, ...target });
}

/** Deliver one signed transaction (a purchase, or an unfinished one found at launch). Safe to repeat. */
export function deliverTransaction(signedTransaction: string) {
  return api.post<TransactionOutcome>('/billing/apple/transactions', { signedTransaction });
}

/** Restore: the device's signed transactions, then Apple's history on the server. */
export function restorePurchases(signedTransactions: string[]) {
  return api.post<{ device: TransactionOutcome[]; apple: { available: boolean; results: TransactionOutcome[] } | null; purchases: ApplePurchaseRecord[] }>(
    '/billing/apple/restore',
    { signedTransactions },
  );
}

export function listPurchases() {
  return api.get<ApplePurchaseRecord[]>('/billing/apple/transactions');
}
