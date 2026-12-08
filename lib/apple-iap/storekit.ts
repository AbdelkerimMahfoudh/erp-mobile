import { Platform } from 'react-native';
import { createIntent, deliverTransaction, restorePurchases, type IntentTarget, type TransactionOutcome } from './api';

/**
 * StoreKit, through expo-iap (docs/123 §5). The rules this file keeps:
 *
 * - A purchase starts with a server intent; its token goes to Apple as `appAccountToken`, so the charge is bound to this
 *   business and store whatever happens next.
 * - A transaction is FINISHED only after the server has recorded it (any 200 answer). Until then StoreKit keeps it and
 *   gives it back at the next launch: a killed app, no network, or a server error never loses a paid purchase.
 * - Restore sends every signed transaction the device still has; the server then asks Apple's history for the rest.
 *
 * The StoreKit calls are behind `Kit` so the rules are testable without a device.
 */
export interface KitPurchase {
  id: string;
  productId: string;
  purchaseToken?: string | null;
}

export interface KitProduct {
  id: string;
  displayPrice: string;
  displayName?: string | null;
}

export interface Kit {
  connect(): Promise<void>;
  products(skus: string[]): Promise<KitProduct[]>;
  buy(sku: string, appAccountToken: string): Promise<void>;
  onPurchase(listener: (p: KitPurchase) => void): () => void;
  onError(listener: (e: { code?: string; message?: string }) => void): () => void;
  unfinished(): Promise<KitPurchase[]>;
  owned(): Promise<KitPurchase[]>;
  jwsOf(transactionId: string): Promise<string | null>;
  finish(p: KitPurchase): Promise<void>;
}

export type SettleResult = { kind: 'recorded'; outcome: TransactionOutcome } | { kind: 'retry_later' };

async function signedOf(kit: Kit, p: KitPurchase): Promise<string | null> {
  return p.purchaseToken || (await kit.jwsOf(p.id));
}

/** Tell the server about one transaction; finish it only once the server has it. */
export async function settle(kit: Kit, p: KitPurchase, deliver = deliverTransaction): Promise<SettleResult> {
  const jws = await signedOf(kit, p);
  if (!jws) return { kind: 'retry_later' };
  try {
    const outcome = await deliver(jws);
    await kit.finish(p);
    return { kind: 'recorded', outcome };
  } catch {
    // No answer, a server error, the server not configured (503), or a refusal of the signature itself: never
    // finished without a server record. StoreKit keeps it and gives it back at the next launch; the server can also
    // get it from Apple's notification or history.
    return { kind: 'retry_later' };
  }
}

/** At launch, and whenever StoreKit reports one: every unfinished transaction is delivered. */
export async function settleUnfinished(kit: Kit, deliver = deliverTransaction): Promise<SettleResult[]> {
  const out: SettleResult[] = [];
  for (const p of await kit.unfinished()) out.push(await settle(kit, p, deliver));
  return out;
}

/** Start a purchase: the server's intent first, then Apple's sheet. The result arrives through `onPurchase`. */
export async function startPurchase(kit: Kit, productId: string, target: IntentTarget, intent = createIntent): Promise<void> {
  const { appAccountToken } = await intent(productId, target);
  await kit.buy(productId, appAccountToken);
}

/** Restore purchases: everything the device holds, then the server's records and Apple's history. */
export async function restore(kit: Kit, send = restorePurchases) {
  const owned = await kit.owned();
  const signed = (await Promise.all(owned.map((p) => signedOf(kit, p)))).filter((s): s is string => !!s);
  return send(signed);
}

/** Apple In-App Purchase is offered on iOS only; Android keeps its own way (docs/123). */
export const APPLE_IAP_AVAILABLE = Platform.OS === 'ios';

/** The real StoreKit, loaded only on iOS so other platforms never touch the native module. */
export function storeKit(): Kit {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const iap = require('expo-iap') as typeof import('expo-iap');
  const asKit = (p: { id: string; productId: string; purchaseToken?: string | null }): KitPurchase => ({ id: p.id, productId: p.productId, purchaseToken: p.purchaseToken ?? null });
  return {
    connect: async () => {
      await iap.initConnection();
    },
    products: async (skus) => {
      const found = (await iap.fetchProducts({ skus, type: 'in-app' })) ?? [];
      return found.map((p) => ({ id: p.id, displayPrice: p.displayPrice, displayName: p.displayName ?? p.title }));
    },
    buy: async (sku, appAccountToken) => {
      await iap.requestPurchase({ request: { apple: { sku, appAccountToken, andDangerouslyFinishTransactionAutomatically: false } }, type: 'in-app' });
    },
    onPurchase: (listener) => {
      const sub = iap.purchaseUpdatedListener((p) => listener(asKit(p)));
      return () => sub.remove();
    },
    onError: (listener) => {
      const sub = iap.purchaseErrorListener((e) => listener({ code: String(e.code), message: e.message }));
      return () => sub.remove();
    },
    unfinished: async () => ((await iap.getPendingTransactionsIOS()) ?? []).map(asKit),
    owned: async () => ((await iap.getAvailablePurchases()) ?? []).map(asKit),
    jwsOf: async (id) => (await iap.getTransactionJwsIOS(id)) ?? null,
    finish: async (p) => {
      await iap.finishTransaction({ purchase: { id: p.id, productId: p.productId, purchaseToken: p.purchaseToken } as never, isConsumable: false });
    },
  };
}
