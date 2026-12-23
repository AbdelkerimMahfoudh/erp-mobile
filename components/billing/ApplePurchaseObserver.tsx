import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../../hooks/useAuth';
import { APPLE_IAP_AVAILABLE, settle, settleUnfinished, storeKit } from '../../lib/apple-iap/storekit';
import { qk } from '../../lib/query-keys';

/**
 * Mounted once at the root, on iOS, while someone is signed in (docs/123 §4.1). It renders nothing.
 *
 * At launch it delivers every transaction StoreKit still holds unfinished — the app killed after Apple charged, no
 * network, a server error, an Ask to Buy approved while the app was closed — and then listens for new ones. Each is
 * finished only after the server recorded it. Access then refreshes from the server.
 */
export function ApplePurchaseObserver() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const signedIn = !!user;

  useEffect(() => {
    if (!APPLE_IAP_AVAILABLE || !signedIn) return;
    let stop = () => {};
    let cancelled = false;
    const kit = storeKit();
    const refresh = () => void queryClient.invalidateQueries({ queryKey: qk.entitlement() });
    void (async () => {
      try {
        await kit.connect();
        if (cancelled) return;
        stop = kit.onPurchase((p) => {
          void settle(kit, p).then((r) => r.kind === 'recorded' && refresh());
        });
        const done = await settleUnfinished(kit);
        if (done.some((r) => r.kind === 'recorded')) refresh();
      } catch {
        // StoreKit unavailable (a simulator without a StoreKit configuration): nothing to recover now.
      }
    })();
    return () => {
      cancelled = true;
      stop();
    };
  }, [signedIn, queryClient]);

  return null;
}
