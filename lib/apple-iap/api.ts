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
  | { targetKind: 'store_request'; requestId: string };

/** Reserve a purchase: the token Apple carries back, binding the charge to this business and store. */
export function createIntent(productId: string, target: IntentTarget) {
  return api.post<{ appAccountToken: string; expiresAt: string }>('/billing/apple/intents', { productId, ...target });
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
