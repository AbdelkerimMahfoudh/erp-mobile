import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Stack, useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { MapPin, Store } from 'lucide-react-native';
import { Button, Card, ErrorState, InlineNotice, ListRow, Screen, SkeletonList, Text } from '../../components/ui';
import { APPLE_IAP_AVAILABLE } from '../../lib/apple-iap/storekit';
import { usePermission } from '../../lib/permissions';
import { api } from '../../lib/api-client';
import { BRANCH_REQUESTS_KEY, stateBodyKey, stateLabelKey, type BranchRequest } from '../../lib/branch-requests';
import { space } from '../../lib/design/tokens';
import { useTranslation } from '../../lib/i18n';

/**
 * A store waiting for activation (0130): its name, its location and where it stands, as the server says. It cannot be
 * chosen or used from here. On iOS (docs/123) the Owner opens it by buying its first months in Plans and access, through
 * Apple; elsewhere the instructions go to their verified WhatsApp number, and nothing here is about paying.
 */
export default function BranchRequestStatus() {
  const { t } = useTranslation();
  const { id } = useLocalSearchParams<{ id: string }>();
  const query = useQuery({
    queryKey: [...BRANCH_REQUESTS_KEY, id],
    queryFn: () => api.get<BranchRequest>(`/branches/requests/${id}`),
    enabled: typeof id === 'string' && id.length > 0,
  });
  const r = query.data;
  const router = useRouter();
  const runsBusiness = usePermission('settings.manage');
  const buyHere = APPLE_IAP_AVAILABLE && runsBusiness && (r?.state === 'pending_activation' || r?.state === 'rejected');

  return (
    <Screen gap="lg">
      <Stack.Screen options={{ title: t('branchRequest.statusTitle') }} />
      {query.isLoading ? (
        <SkeletonList count={2} />
      ) : query.isError || !r ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      ) : (
        <View style={styles.body}>
          <Card>
            <ListRow flat leading={Store} title={r.name} subtitle={t(stateLabelKey(r.state))} />
            {r.address ? <ListRow flat leading={MapPin} title={r.address} subtitle={t('branchRequest.location')} /> : null}
          </Card>
          <InlineNotice tone={r.state === 'active' ? 'success' : r.state === 'rejected' || r.state === 'cancelled' ? 'warning' : 'info'}>
            {buyHere ? t('branchRequest.stateBody.pending_activation_apple') : t(stateBodyKey(r.state))}
          </InlineNotice>
          {buyHere ? <Button title={t('branchRequest.buy')} onPress={() => router.push('/plans' as Href)} /> : null}
          {r.state !== 'active' ? (
            <Text variant="caption" tone="secondary">
              {t('branchRequest.notUsable')}
            </Text>
          ) : null}
        </View>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({ body: { gap: space.md } });
