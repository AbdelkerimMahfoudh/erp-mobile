/// <reference types="jest" />
/**
 * Deleting an account created by email (0144; owner, 2026-12-11). An account with no WhatsApp number confirms its
 * deletion with a code sent to its verified email; a verified number, when there is one, stays where the code goes; an
 * account with neither is still asked to verify a contact first.
 */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider } from '../lib/design/theme';
import { t } from '../lib/i18n';
import type { AccountView, DeletionRequestView } from '../types/api';

jest.mock('../lib/api-client', () => {
  class ApiError extends Error {
    status: number;
    code?: string;
    constructor(message: string, status = 500, code?: string) {
      super(message);
      this.status = status;
      this.code = code;
    }
  }
  return {
    __esModule: true,
    ApiError,
    api: { get: jest.fn(), post: jest.fn(), patch: jest.fn(), put: jest.fn(), delete: jest.fn() },
    clearSession: jest.fn(),
  };
});
jest.mock('../hooks/useAuth', () => ({
  __esModule: true,
  useAuth: () => ({ user: { id: 'u1', name: 'Mariem', login: 'mariem', publicStoreId: 'S1' }, bootstrapping: false, signOut: jest.fn(), forgetDeletedLogin: jest.fn() }),
  AuthProvider: ({ children }: { children: React.ReactNode }) => children,
}));

import { api } from '../lib/api-client';
import DeleteAccountScreen from '../app/account/delete';
import { textInputs } from './tree';

const base: AccountView = {
  id: 'u1', name: 'Mariem', login: 'mariem', personalId: 'P-1', phone: null, phoneVerifiedAt: null, email: 'mariem@example.test',
  emailVerifiedAt: '2026-12-01T09:00:00.000Z', whatsappVerified: false, deletionKind: 'company_closure', deletion: null,
};
const sent: DeletionRequestView = {
  id: 'd1', kind: 'company_closure', status: 'awaiting_code', destinationMasked: 'm***@example.test', language: 'en', createdAt: '2026-12-11T09:00:00.000Z',
  codeSentAt: '2026-12-11T09:00:00.000Z', codeExpiresAt: '2026-12-11T09:05:00.000Z', attemptsRemaining: 5, resendAvailableAt: null,
  delivered: true, deliveryProblem: null, confirmedAt: null, completedAt: null, cancelledAt: null, failure: null, retained: null,
};

async function show(me: AccountView) {
  (api.get as jest.Mock).mockImplementation(async (path: string) => {
    if (path === '/account') return me;
    if (path === '/account/deletion') return null;
    throw new Error(`unexpected read ${path}`);
  });
  (api.post as jest.Mock).mockImplementation(async (path: string) => {
    if (path === '/account/deletion/request') return sent;
    throw new Error(`unexpected write ${path}`);
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  await render(
    <ThemeProvider>
      <QueryClientProvider client={client}>
        <DeleteAccountScreen />
      </QueryClientProvider>
    </ThemeProvider>,
  );
}

beforeEach(() => {
  (api.get as jest.Mock).mockReset();
  (api.post as jest.Mock).mockReset();
});

it('an account with no number is told the code goes to its verified email, and can ask for it', async () => {
  await show(base);
  expect(await screen.findByText(t('account.delete.to', { destination: 'mariem@example.test' }))).toBeTruthy();
  expect(screen.queryByText(t('account.delete.needNumber'))).toBeNull();

  await fireEvent.changeText(textInputs()[0], 'mariem-pw');
  await fireEvent.press(screen.getByText(t('account.delete.send')));
  expect(api.post).toHaveBeenCalledWith('/account/deletion/request', expect.objectContaining({ password: 'mariem-pw' }));
  expect(await screen.findByText(t('account.delete.codeSent', { destination: 'm***@example.test' }))).toBeTruthy();
});

it('a verified number stays where the code goes, even with a verified email beside it', async () => {
  await show({ ...base, phone: '+22231234567', phoneVerifiedAt: '2026-12-01T09:00:00.000Z', whatsappVerified: true });
  expect(await screen.findByText(t('account.delete.to', { destination: '+22231234567' }))).toBeTruthy();
});

it('an unverified email is not a way: with no verified contact, the account is asked to verify one first', async () => {
  await show({ ...base, emailVerifiedAt: null });
  expect(await screen.findByText(t('account.delete.needNumber'))).toBeTruthy();
  expect(screen.queryByText(t('account.delete.send'))).toBeNull();
});
