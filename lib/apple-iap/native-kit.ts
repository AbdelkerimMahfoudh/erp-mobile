import type { Kit, KitPurchase } from './storekit';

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
      // `all`, not `in-app`: OpenIAP files a non-renewing subscription (every Dukan product) under subscriptions, so an
      // `in-app` query returned none of them and every price stayed blank (docs/132).
      const found = (await iap.fetchProducts({ skus, type: 'all' })) ?? [];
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
    requestRefund: async (sku) => {
      const status = await iap.beginRefundRequestIOS(sku);
      return status === 'success' ? 'submitted' : status === 'userCancelled' ? 'cancelled' : 'unknown';
    },
    finish: async (p) => {
      await iap.finishTransaction({ purchase: { id: p.id, productId: p.productId, purchaseToken: p.purchaseToken } as never, isConsumable: false });
    },
  };
}
