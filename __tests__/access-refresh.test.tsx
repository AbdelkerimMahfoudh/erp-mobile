/// <reference types="jest" />
/**
 * A payment confirmed elsewhere shows at once (2026-12-11): the owner pays on the Dukan portal (or Apple records a
 * purchase) and opens the app. Store access must not keep the five-minute-old answer:
 *
 * - coming back to the screen reads the access again, whatever the cache's age;
 * - bringing the app back to the front reads it again, on every screen.
 */
import React from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { act, render, screen } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider } from '../lib/design/theme';
import { t } from '../lib/i18n';

/** Every focus callback a screen registered: calling them is the screen coming back into view. */
const focusCallbacks: Array<() => void> = [];
jest.mock('expo-router', () => ({
  ...jest.requireActual('./mocks/expo-router'),
  useFocusEffect: (cb: () => void) => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { useEffect: effect } = require('react');
    effect(() => {
      focusCallbacks.push(cb);
      cb();
    }, [cb]);
  },
}));
jest.mock('../lib/api-client', () => ({
  __esModule: true,
  ApiError: class ApiError extends Error {},
  api: { get: jest.fn(), post: jest.fn(), patch: jest.fn(), put: jest.fn(), delete: jest.fn() },
  clearSession: jest.fn(),
}));
jest.mock('../hooks/useAuth', () => ({
  __esModule: true,
  useAuth: () => ({ user: { id: 'u1', name: 'Aicha', login: 'aicha', publicStoreId: 'S1' }, bootstrapping: false, signOut: jest.fn(), signIn: jest.fn(), chooseAccount: jest.fn(), adoptSession: jest.fn() }),
  AuthProvider: ({ children }: { children: React.ReactNode }) => children,
}));

import { api } from '../lib/api-client';
import AccessScreen from '../app/access';
import { AccessForegroundRefresh } from '../components/billing/AccessForegroundRefresh';

const paidTo = (periodEnd: string, daysRemaining: number) => ({
  state: 'active', periodEnd, graceEnd: null, daysRemaining, graceHoursRemaining: 0, subscribedBranchCount: 1, activeBranchCount: 1,
  includedSeats: 1, additionalSeats: 0, seatLimit: 1, seatsUsed: 0, overLimit: false, canRead: true, canWrite: true,
  isComplimentary: false, status: 'activated', calculatedAt: '2026-12-11T20:00:00.000Z', trial: null, timeZone: 'Africa/Nouakchott',
});
const BEFORE = paidTo('2026-12-18T19:13:52.282Z', 7);
const AFTER = paidTo('2027-12-18T19:13:52.282Z', 372);

let current: object = BEFORE;
let appStateListener: ((s: AppStateStatus) => void) | null = null;

beforeEach(() => {
  focusCallbacks.length = 0;
  current = BEFORE;
  (api.get as jest.Mock).mockReset();
  (api.get as jest.Mock).mockImplementation(async (path: string) => {
    if (path === '/entitlement') return current;
    throw new Error(`unexpected read ${path}`);
  });
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, l: (s: AppStateStatus) => void) => {
    appStateListener = l;
    return { remove: () => (appStateListener = null) };
  }) as never);
});

async function renderScreen(withForeground = false) {
  // The app's own default: a read is fresh for 30 seconds, the entitlement for five minutes.
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30_000 } } });
  return render(
    <ThemeProvider>
      <QueryClientProvider client={client}>
        {withForeground ? <AccessForegroundRefresh /> : null}
        <AccessScreen />
      </QueryClientProvider>
    </ThemeProvider>,
  );
}

const until = (date: string) => t('access.active.until', { date });

it('coming back to Store access shows a payment confirmed meanwhile, inside the five-minute cache', async () => {
  await renderScreen();
  expect(await screen.findByText(until('18 Dec 2026'))).toBeTruthy();

  current = AFTER; // the admin confirms the portal payment
  await act(async () => {
    focusCallbacks.forEach((cb) => cb());
  });
  expect(await screen.findByText(until('18 Dec 2027'))).toBeTruthy();
  expect(screen.queryByText(until('18 Dec 2026'))).toBeNull();
});

it('bringing the app back to the front shows it too', async () => {
  await renderScreen(true);
  expect(await screen.findByText(until('18 Dec 2026'))).toBeTruthy();
  expect(appStateListener).not.toBeNull();

  current = AFTER;
  await act(async () => {
    appStateListener!('background');
    appStateListener!('active');
  });
  expect(await screen.findByText(until('18 Dec 2027'))).toBeTruthy();
});

it('a trial with a paid year queued after it is dated by the paid end, as Plans is', async () => {
  current = {
    ...AFTER,
    state: 'trial_active',
    trial: { status: 'active', durationHours: 168, durationDays: 7, claimedAt: '2026-12-11T19:13:52.282Z', startedAt: '2026-12-11T19:13:52.282Z', endsAt: '2026-12-18T19:13:52.282Z', timeZone: 'Africa/Nouakchott', accessAfterTrial: { kind: 'paid', startsAt: '2026-12-18T19:13:52.282Z' } },
  };
  await renderScreen();
  expect(await screen.findByText(until('18 Dec 2027'))).toBeTruthy();
  expect(screen.queryByText(/18 Dec 2026/)).toBeNull();
});
