import { useEffect } from 'react';
import { AppState } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../../hooks/useAuth';
import { qk } from '../../lib/query-keys';

/**
 * Mounted once at the root while someone is signed in; renders nothing. When the app comes back to the front, the
 * business's access is read again (2026-12-11): a payment confirmed on the portal while the phone was in a pocket shows
 * as soon as the app is opened, on every screen, instead of after the five-minute cache.
 */
export function AccessForegroundRefresh() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const signedIn = !!user;

  useEffect(() => {
    if (!signedIn) return;
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active') void queryClient.invalidateQueries({ queryKey: qk.entitlement() });
    });
    return () => sub.remove();
  }, [signedIn, queryClient]);

  return null;
}