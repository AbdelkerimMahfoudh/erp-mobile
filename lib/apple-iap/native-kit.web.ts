import type { Kit } from './storekit';

/**
 * The web build has no StoreKit: Apple In-App Purchase is offered on iOS only (`APPLE_IAP_AVAILABLE`), so expo-iap —
 * and the store pages its library code can open — stays out of the web bundle. `lib/apple-iap/native-kit.ts` is the
 * iPhone module; both export the same name.
 */
export function storeKit(): Kit {
  throw new Error('StoreKit is not available on the web');
}
