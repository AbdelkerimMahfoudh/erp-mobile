import React, { useEffect, useMemo, useState } from 'react';
import { Alert, ScrollView, StyleSheet, View } from 'react-native';
import { Stack } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { RotateCcw } from 'lucide-react-native';
import { Button, Card, Chip, EmptyState, InlineNotice, PermissionNotice, Screen, SegmentedControl, SkeletonList, Text } from '../components/ui';
import { api } from '../lib/api-client';
import { APPLE_IAP_AVAILABLE, restore, startPurchase, storeKit, type Kit, type KitProduct } from '../lib/apple-iap/storekit';
import { OFFER_MONTHS, storeProductId, seatProductId, allProductIds, type OfferMonths, type StoreActivity } from '../lib/apple-iap/products';
import { seatOffers, type IntentTarget } from '../lib/apple-iap/api';
import { heldLines, needsRenewalFirst, seatLines, type SeatLine } from '../lib/apple-iap/seat-lines';
import { BRANCH_REQUESTS_KEY, isWaiting, type BranchRequest } from '../lib/branch-requests';
import { space } from '../lib/design/tokens';
import { useFreshEntitlement, type StoreAccess } from '../lib/entitlement';
import { formatDate } from '../lib/format';
import { displayName } from '../lib/display-name';
import { useTranslation, type TranslationKey } from '../lib/i18n';
import { usePermission } from '../lib/permissions';
import { qk } from '../lib/query-keys';
import { toast } from '../lib/toast';
import { endAfter, planLine, type PlanTarget } from '../lib/apple-iap/plan-lines';
import { splitCoverage } from '../lib/store-coverage';

/**
 * Plans and access (iOS, Owner; docs/123 §5).
 *
 * Every store with its state and the date it runs to — shown BEFORE anything can be bought — then "Add 1, 3 or 12
 * months" for that one store, at Apple's price, through Apple's sheet. A store added in the app and still waiting is
 * bought the same way. An extra seat for a store is offered only for a duration its paid access contains, with the
 * seat's exact start and end shown first (D3); the server refuses anything else. Prices are Apple's localized ones
 * (StoreKit `displayPrice`), never written in the app. Purchases never renew. Restore purchases is at the bottom. No website, no other price, no
 * other way to pay is mentioned (App Store guideline 3.1.3).
 */
export default function PlansScreen() {
  const { t, language } = useTranslation();
  const runsBusiness = usePermission('settings.manage');
  const entitlement = useFreshEntitlement();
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
        const found = await kit.products(allProductIds());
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

  const buySeat = (storeId: string, storeName: string, line: Extract<SeatLine, { kind: 'buy' }>) => {
    if (!kit) return;
    const productId = seatProductId(line.months);
    // The seat's exact dates, before Apple's sheet. The server checks the same rule again when the intent is made.
    Alert.alert(t('plans.confirm.title', { store: storeName }), t('plans.seats.confirm', { start: formatDate(line.startsAt), end: formatDate(line.endsAt) }), [
      { text: t('action.cancel'), style: 'cancel' },
      {
        text: t('plans.confirm.continue'),
        onPress: () => {
          setBusy(productId + storeId);
          startPurchase(kit, productId, { targetKind: 'seat', branchId: storeId })
            .then(() => toast.success(t('plans.purchase.sent')))
            .catch((e: unknown) => toast.error(String((e as { message?: string })?.message ?? '').includes('store_renewal_required') ? t('plans.seats.renewalRequired') : t('plans.purchase.failed')))
            .finally(() => {
              setBusy(null);
              refresh();
              void queryClient.invalidateQueries({ queryKey: ['apple-seat-offers', storeId] });
            });
        },
      },
    ]);
  };

  /** Apple's own refund sheet for a held seat purchase. Apple decides; the server hears of it by notification. */
  const requestRefund = (productId: string) => {
    if (!kit?.requestRefund) return toast.error(t('plans.seats.refund.failed'));
    setBusy('refund:' + productId);
    kit
      .requestRefund(productId)
      .then((r) => (r === 'submitted' ? toast.success(t('plans.seats.refund.sent')) : undefined))
      .catch(() => toast.error(t('plans.seats.refund.failed')))
      .finally(() => {
        setBusy(null);
        refresh();
      });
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
    <Offer target={target} activity={activity} prices={prices} busy={busy} onBuy={buy} />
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
            <SeatSection storeId={s.branchId} storeName={displayName(s, language)} prices={prices} busy={busy} onBuy={buySeat} onRefund={requestRefund} />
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

/**
 * One store's offer (owner's choice C, 2026-12-11): pick 1, 3 or 12 months, see Apple's price and the date the store
 * would then run to, and buy with one button. Starts on 1 month, the smallest commitment.
 */
function Offer({ target, activity, prices, busy, onBuy }: {
  target: PlanTarget;
  activity: StoreActivity;
  prices: Record<string, KitProduct>;
  busy: string | null;
  onBuy: (target: PlanTarget, activity: StoreActivity, months: OfferMonths) => void;
}) {
  const { t } = useTranslation();
  const [months, setMonths] = useState<OfferMonths>(1);
  const productId = storeProductId(activity, months);
  const p = prices[productId];
  return (
    <View style={styles.offer}>
      <SegmentedControl
        size="sm"
        value={String(months)}
        onChange={(v) => setMonths(Number(v) as OfferMonths)}
        options={OFFER_MONTHS.map((m) => ({ value: String(m), label: t(`plans.offer.months.${m}` as TranslationKey) }))}
        disabled={busy !== null}
      />
      <Text variant="display" style={styles.center}>{p?.displayPrice ?? '…'}</Text>
      <Text variant="caption" tone="secondary" style={styles.center}>
        {t('plans.offer.endAfter', { date: formatDate(endAfter(target, months).toISOString()) })}
      </Text>
      <Button
        title={t(`plans.offer.buy.${months}` as TranslationKey)}
        disabled={!p || busy !== null}
        loading={busy === productId + target.id}
        onPress={() => onBuy(target, activity, months)}
      />
    </View>
  );
}

/** Extra seats for one store (D3): each duration with its dates, or why the store must be renewed first. */
function SeatSection({ storeId, storeName, prices, busy, onBuy, onRefund }: {
  storeId: string;
  storeName: string;
  prices: Record<string, KitProduct>;
  busy: string | null;
  onBuy: (storeId: string, storeName: string, line: Extract<SeatLine, { kind: 'buy' }>) => void;
  onRefund: (productId: string) => void;
}) {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ['apple-seat-offers', storeId], queryFn: () => seatOffers(storeId) });
  const lines = seatLines(q.data);
  const held = heldLines(q.data);
  if (lines.length === 0 && held.length === 0) return null;
  const paidUntil = q.data?.paidUntil ?? null;
  return (
    <View style={styles.offers}>
      <Text variant="bodyStrong">{t('plans.seats.title')}</Text>
      <Text variant="caption" tone="secondary">{t('plans.seats.hint')}</Text>
      {held.map((h) => (
        <InlineNotice key={h.transactionId} tone="warning">
          {[
            t('plans.seats.held.why', { months: h.months, date: formatDate(h.purchasedAt) }),
            t('plans.seats.held.start', { date: formatDate(h.requiredPaidUntil), months: h.months, start: formatDate(h.wouldRun.startsAt), end: formatDate(h.wouldRun.endsAt) }),
            h.refundReminder ? t('plans.seats.held.reminder') : t('plans.seats.held.refundHint'),
            t('plans.seats.held.refundTarget', { months: h.months }),
          ].join('\n\n')}
        </InlineNotice>
      ))}
      {held.map((h) => (
        <Button
          key={'refund' + h.transactionId}
          variant="ghost"
          title={t('plans.seats.held.refund')}
          disabled={busy !== null}
          loading={busy === 'refund:' + h.productId}
          onPress={() => onRefund(h.productId)}
        />
      ))}
      {lines.length === 0 ? null : needsRenewalFirst(lines) ? (
        <InlineNotice tone="info">{paidUntil ? t('plans.seats.renewFirst.until', { date: formatDate(paidUntil) }) : t('plans.seats.renewFirst.none')}</InlineNotice>
      ) : (
        lines.map((l) => {
          const p = prices[seatProductId(l.months)];
          const dates = t('plans.seats.dates', { start: formatDate(l.startsAt), end: formatDate(l.endsAt) });
          return l.kind === 'buy' ? (
            <View key={l.months}>
              <Button
                variant="secondary"
                title={t(`plans.seats.add.${l.months}` as TranslationKey, { price: p?.displayPrice ?? '…' })}
                disabled={!p || busy !== null}
                loading={busy === seatProductId(l.months) + storeId}
                onPress={() => onBuy(storeId, storeName, l)}
              />
              <Text variant="caption" tone="secondary">{dates}</Text>
            </View>
          ) : (
            <Text key={l.months} variant="caption" tone="tertiary">
              {t('plans.seats.tooLong', { months: l.months, end: formatDate(l.endsAt), date: paidUntil ? formatDate(paidUntil) : '—' })}
            </Text>
          );
        })
      )}
    </View>
  );
}

function StoreEnd({ store }: { store: StoreAccess }) {
  const { t } = useTranslation();
  if (store.state === 'locked') return <Text variant="body">{t('plans.end.locked')}</Text>;
  // D5: paid time split by an Apple refund — each range shown, never one "active until" across the gap.
  const split = splitCoverage(store.paidCoverage, Date.now());
  if (split) {
    return (
      <View>
        <Text variant="body">{t('plans.end.split')}</Text>
        {split.map((l) => (
          <Text key={l.kind + l.startsAt} variant="caption" tone={l.kind === 'paid' ? undefined : 'secondary'}>
            {t(l.kind === 'paid' ? 'plans.end.paidRange' : 'plans.end.uncoveredRange', { start: formatDate(l.startsAt), end: formatDate(l.endsAt) })}
          </Text>
        ))}
      </View>
    );
  }
  const end = runningEnd(store);
  const test = sandboxEnd(store);
  return (
    <View>
      <Text variant="body">{end ? t('plans.end.until', { date: formatDate(end) }) : t('plans.end.ended')}</Text>
      {/* 2026-12-11: a test purchase (TestFlight, App Review) is shown on its own, so its effect is always visible — even
          when paid time already runs past it and the date above does not move. */}
      {test ? <Text variant="caption" tone="secondary">{t('plans.end.sandbox', { date: formatDate(test) })}</Text> : null}
    </View>
  );
}

/** The end of a store's running test-purchase access (0140), from the server; null when none runs. */
export function sandboxEnd(s: Pick<StoreAccess, 'sandboxUntil'>, now = Date.now()): string | null {
  return s.sandboxUntil && Date.parse(s.sandboxUntil) > now ? s.sandboxUntil : null;
}

const styles = StyleSheet.create({
  list: { gap: space.base, paddingBottom: space['3xl'] },
  card: { gap: space.sm },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  offers: { gap: space.xs },
  offer: { gap: space.sm, marginTop: space.xs },
  center: { textAlign: 'center' },
});
