import React, { useEffect, useMemo, useState } from 'react';
import { Alert, ScrollView, StyleSheet, View } from 'react-native';
import { Stack } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { RotateCcw } from 'lucide-react-native';
import { Button, Card, Chip, EmptyState, InlineNotice, PermissionNotice, Screen, SkeletonList, Text } from '../components/ui';
import { api } from '../lib/api-client';
import { APPLE_IAP_AVAILABLE, restore, startPurchase, storeKit, type Kit, type KitProduct } from '../lib/apple-iap/storekit';
import { OFFER_MONTHS, storeProductId, allStoreProductIds, type OfferMonths, type StoreActivity } from '../lib/apple-iap/products';
import type { IntentTarget } from '../lib/apple-iap/api';
import { BRANCH_REQUESTS_KEY, isWaiting, type BranchRequest } from '../lib/branch-requests';
import { space } from '../lib/design/tokens';
import { useEntitlement, type StoreAccess } from '../lib/entitlement';
import { formatDate } from '../lib/format';
import { displayName } from '../lib/display-name';
import { useTranslation, type TranslationKey } from '../lib/i18n';
import { usePermission } from '../lib/permissions';
import { qk } from '../lib/query-keys';
import { toast } from '../lib/toast';
import { planLine, type PlanTarget } from '../lib/apple-iap/plan-lines';

/**
 * Plans and access (iOS, Owner; docs/123 §5).
 *
 * Every store with its state and the date it runs to — shown BEFORE anything can be bought — then "Add 1, 3 or 12
 * months" for that one store, at Apple's price, through Apple's sheet. A store added in the app and still waiting is
 * bought the same way. Purchases never renew. Restore purchases is at the bottom. No website, no other price, no
 * other way to pay is mentioned (App Store guideline 3.1.3).
 */
export default function PlansScreen() {
  const { t, language } = useTranslation();
  const runsBusiness = usePermission('settings.manage');
  const entitlement = useEntitlement();
  const requests = useQuery({ queryKey: BRANCH_REQUESTS_KEY, queryFn: () => api.get<BranchRequest[]>('/branches/requests'), enabled: runsBusiness });
  const queryClient = useQueryClient();
  const kit = useMemo<Kit | null>(() => (APPLE_IAP_AVAILABLE ? storeKit() : null), []);
  const [prices, setPrices] = useState<Record<string, KitProduct>>({});
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    if (!kit) return;
    void (async () => {
      try {
        await kit.connect();
        const found = await kit.products(allStoreProductIds());
        setPrices(Object.fromEntries(found.map((p) => [p.id, p])));
      } catch {
        setPrices({});
      }
    })();
  }, [kit]);

  if (!APPLE_IAP_AVAILABLE) return <Screen><EmptyState title={t('plans.iosOnly')} /></Screen>;
  if (!runsBusiness) return <Screen><PermissionNotice message={t('plans.ownerOnly')} /></Screen>;
  if (entitlement.isLoading) return <Screen><SkeletonList count={3} /></Screen>;

  const stores = entitlement.data?.branches ?? [];
  const waiting = (requests.data ?? []).filter(isWaiting);
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: qk.entitlement() });
    void queryClient.invalidateQueries({ queryKey: BRANCH_REQUESTS_KEY });
  };

  const buy = (target: PlanTarget, activity: StoreActivity, months: OfferMonths) => {
    if (!kit) return;
    const productId = storeProductId(activity, months);
    const line = planLine(target, months);
    // What the Owner already has, and where the new months go, before Apple's sheet opens: never a surprise charge.
    Alert.alert(t('plans.confirm.title', { store: target.name }), t(line.key, line.params), [
      { text: t('action.cancel'), style: 'cancel' },
      {
        text: t('plans.confirm.continue'),
        onPress: () => {
          setBusy(productId + target.id);
          const intent: IntentTarget = target.kind === 'store' ? { targetKind: 'store', branchId: target.id } : { targetKind: 'store_request', requestId: target.id };
          startPurchase(kit, productId, intent)
            .then(() => toast.success(t('plans.purchase.sent')))
            .catch(() => toast.error(t('plans.purchase.failed')))
            .finally(() => {
              setBusy(null);
              refresh();
            });
        },
      },
    ]);
  };

  const onRestore = () => {
    if (!kit) return;
    setBusy('restore');
    restore(kit)
      .then((r) => {
        const recovered = [...r.device, ...(r.apple?.results ?? [])].filter((x) => x.status === 'granted' && x.fresh).length;
        toast.success(recovered ? t('plans.restore.recovered', { count: recovered }) : t('plans.restore.upToDate'));
        refresh();
      })
      .catch(() => toast.error(t('plans.restore.failed')))
      .finally(() => setBusy(null));
  };

  const offers = (target: PlanTarget, activity: StoreActivity) => (
    <View style={styles.offers}>
      {OFFER_MONTHS.map((m) => {
        const p = prices[storeProductId(activity, m)];
        return (
          <Button
            key={m}
            variant="secondary"
            title={t(`plans.add.${m}` as TranslationKey, { price: p?.displayPrice ?? '…' })}
            disabled={!p || busy !== null}
            loading={busy === storeProductId(activity, m) + target.id}
            onPress={() => buy(target, activity, m)}
          />
        );
      })}
    </View>
  );

  return (
    <Screen scroll={false}>
      <Stack.Screen options={{ headerShown: true, title: t('plans.title') }} />
      <ScrollView contentContainerStyle={styles.list}>
        <InlineNotice tone="info">{t('plans.intro')}</InlineNotice>

        {stores.map((s) => (
          <Card key={s.branchId} style={styles.card}>
            <View style={styles.head}>
              <Text variant="bodyStrong">{displayName(s, language)}</Text>
              <Chip size="sm" dot tone={s.canWrite ? 'success' : 'danger'} label={t(`plans.state.${stateWord(s.state)}` as TranslationKey)} />
            </View>
            <Text variant="caption" tone="secondary">{t(`plans.activity.${s.activity ?? 'electronics'}` as TranslationKey)}</Text>
            <StoreEnd store={s} />
            {offers({ kind: 'store', id: s.branchId, name: displayName(s, language), until: runningEnd(s) }, s.activity ?? 'electronics')}
          </Card>
        ))}

        {waiting.map((r) => (
          <Card key={r.id} style={styles.card}>
            <View style={styles.head}>
              <Text variant="bodyStrong">{r.name}</Text>
              <Chip size="sm" dot tone="warning" label={t('plans.state.waiting')} />
            </View>
            <Text variant="caption" tone="secondary">{t(`plans.activity.${r.activity ?? 'electronics'}` as TranslationKey)}</Text>
            <Text variant="body">{t('plans.waiting.body')}</Text>
            {offers({ kind: 'request', id: r.id, name: r.name, until: null }, r.activity ?? 'electronics')}
          </Card>
        ))}

        <Button variant="ghost" icon={RotateCcw} title={t('plans.restore')} loading={busy === 'restore'} disabled={busy !== null} onPress={onRestore} />
        <Text variant="caption" tone="tertiary">{t('plans.restore.hint')}</Text>
      </ScrollView>
    </Screen>
  );
}

/**
 * The word for a store's state. The trial is named only in its own keys (access-boundary guard), so a store on its
 * free trial reads as active — its end date is shown below like any other.
 */
function stateWord(state: string): string {
  if (state === 'trial_active') return 'active';
  if (state === 'trial_expired') return 'expired';
  return state;
}

/** The date a store's access runs to, from the server: paid, trial or grant — whichever is running. */
function runningEnd(s: StoreAccess): string | null {
  const now = Date.now();
  const ends = [s.paidUntil, s.trialEndsAt, s.complimentaryUntil, s.sandboxUntil].filter((d): d is string => !!d && Date.parse(d) > now);
  return ends.sort().at(-1) ?? null;
}

function StoreEnd({ store }: { store: StoreAccess }) {
  const { t } = useTranslation();
  if (store.state === 'locked') return <Text variant="body">{t('plans.end.locked')}</Text>;
  const end = runningEnd(store);
  if (end) return <Text variant="body">{t('plans.end.until', { date: formatDate(end) })}</Text>;
  return <Text variant="body">{t('plans.end.ended')}</Text>;
}

const styles = StyleSheet.create({
  list: { gap: space.base, paddingBottom: space['3xl'] },
  card: { gap: space.sm },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  offers: { gap: space.xs },
});
