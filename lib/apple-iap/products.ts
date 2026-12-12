/**
 * The App Store catalogue, as the server defines it (erp-backend `src/billing/apple-products.ts`; docs/123).
 * Non-renewing subscriptions: each buys one store's months, or one extra seat at one store (D3). Prices are
 * Apple's, shown from StoreKit — never written here.
 */
export type StoreActivity = 'electronics' | 'money_agent' | 'both';
export const OFFER_MONTHS = [1, 3, 12] as const;
export type OfferMonths = (typeof OFFER_MONTHS)[number];

const SLUG: Record<StoreActivity, string> = { electronics: 'electronics', money_agent: 'agent', both: 'both' };

export function storeProductId(activity: StoreActivity, months: OfferMonths): string {
  return `mr.tsxmr.dukanerp.store.${SLUG[activity]}.${months}m`;
}

/** The three products a store of this activity can buy, in the order shown. */
export function storeProductIds(activity: StoreActivity): string[] {
  return OFFER_MONTHS.map((m) => storeProductId(activity, m));
}

export function seatProductId(months: OfferMonths): string {
  return `mr.tsxmr.dukanerp.seat.${months}m`;
}

/** Every product the app asks StoreKit to load: nine store products and three seat products. */
export function allProductIds(): string[] {
  return [...allStoreProductIds(), ...OFFER_MONTHS.map(seatProductId)];
}

/** Every store product. */
export function allStoreProductIds(): string[] {
  return (['electronics', 'money_agent', 'both'] as StoreActivity[]).flatMap(storeProductIds);
}
