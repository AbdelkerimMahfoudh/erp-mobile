import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { usePathname, useRouter, useSegments } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { api, ApiError, clearSession } from '../lib/api-client';
import { deleteItem, getItem, setItem } from '../lib/storage';
import { TOKEN_KEYS } from '../constants/config';
import { useBranch } from '../lib/branch';
import { useEntitlement } from '../lib/entitlement';
import { branchActivity } from '../lib/activity';
import { usePermissionStore } from '../lib/permissions';
import { qk } from '../lib/query-keys';
import { clearExports } from '../lib/report-export';
import { useSyncEngine } from '../lib/offline/use-sync';
import { useQueue } from '../lib/offline/queue';
import {
  clearCredential,
  clearLegacyCredential,
  deviceMeta,
  loadCredential,
  migrateLegacyCredential,
  rememberStoreId,
  saveCredential,
} from '../lib/device';

import type { AccountChoice, AuthResponse, AuthUser, LoginResult, VerifyContact } from '../types/api';
import { isAccountChoice, isVerifyContact } from '../types/api';
import { credentialNamespace } from '../lib/identifier';
import { entryRoute } from '../lib/navigation/entry';
import { unregisterThisPhone } from '../lib/push';
import { usePushOffer } from '../lib/push-offer';

/**
 * The second half of the credential key, now that there is no login to put
 * there. A constant rather than an empty string, so the stored key reads as a
 * deliberate scheme rather than a missing value.
 */
const IDENTIFIER_SCOPE = 'id';
/** The namespace this session's device credential is kept under: what a deletion forgets (privacy correction, 2026-10-12). */
const SESSION_NAMESPACE_KEY = 'auth.credentialNamespace';

interface AuthContextValue {
  user: AuthUser | null;
  bootstrapping: boolean;
  /**
   * One identifier — a phone number or a personal ID — and a password.
   * No Store ID: the server resolves the shop from the credential.
   *
   * Resolves to `null` on a normal sign-in. When one phone number turns out to
   * belong to a person at more than one shop, it resolves to the choice
   * instead, and the caller finishes with {@link chooseAccount}.
   */
  signIn: (identifier: string, password: string) => Promise<AccountChoice | VerifyContact | null>;
  /** Finish a sign-in that needed a shop picked. The password is not asked again. */
  chooseAccount: (choice: AccountChoice, accountRef: string) => Promise<void>;
  signOut: () => Promise<void>;
  /**
   * After the server deleted this login (or closed its business): the device credential this phone kept for it is
   * forgotten too. The server has already revoked it; nothing on the phone should still name the deleted login.
   */
  forgetDeletedLogin: () => Promise<void>;
  /** Install a session issued by completing a registration. */
  adoptSession: (tokens: { accessToken: string; refreshToken: string }) => Promise<AuthUser>;
  /** Read `/auth/me` again — after the Owner renamed the business or themselves (D225). */
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const queryClient = useQueryClient();
  const [bootstrapping, setBootstrapping] = useState(true);
  const branch = useBranch();

  useEffect(() => {
    (async () => {
      try {
        const token = await getItem(TOKEN_KEYS.ACCESS_TOKEN);
        if (token) {
          const me = await api.get<AuthUser>('/auth/me');
          setUser(me);
          await branch.hydrate();
          await onRestoredSession(me);
        }
      } catch (e) {
        /*
         * Only the server saying this session is over ends it. Offline, a timeout or a server error at launch used to
         * delete the tokens too, so opening the app without a connection signed the person out (review MO1-03). Now
         * the session stays, with the identity this phone stored at sign-in, as it does when the network drops later.
         */
        if (e instanceof ApiError && (e.status === 401 || e.status === 403)) {
          await clearSession();
        } else {
          let known: AuthUser | null = null;
          try {
            const cached = await getItem(TOKEN_KEYS.USER);
            known = cached ? (JSON.parse(cached) as AuthUser) : null;
          } catch {
            known = null;
          }
          if (known) {
            setUser(known);
            await branch.hydrate();
          }
        }
      } finally {
        setBootstrapping(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /**
   * The device namespace of the sign-in attempt currently awaiting a shop
   * choice. A ref, not state: it must not cause a render, and it must be gone
   * the moment the attempt is finished or abandoned.
   */
  const pendingNamespace = useRef<string | null>(null);

  const signIn = async (identifier: string, password: string) => {
    /*
     * Device identity (F1 Stage 3 / 3.1 / 3.2, renamespaced in CP3).
     *
     * The credential used to be namespaced by Store ID + login, both known
     * before the request. Neither is now — that is the whole point of the
     * change — so it is namespaced by the identifier the person typed,
     * folded to one form so `4321 0987` and `43210987` are the same device.
     *
     * Somebody who signs in by phone one day and by personal ID the next
     * finds no credential and the server enrols a new device. That is safe:
     * enrolment happens only after the password is verified. It is also far
     * better than presenting a credential belonging to a different key, which
     * the server would fail closed on — locking them out of their own shop.
     *
     * The pre-3.2 login-only credential can no longer be PRESENTED, because
     * presenting it needed a login the client no longer has before
     * authenticating. Those devices simply re-enrol on first sign-in, and the
     * stale key is cleared below once we know who they are.
     *
     * The server FAILS CLOSED on a credential it cannot verify. There is NO
     * client retry: the error propagates untouched and the login screen shows
     * a blocking device-verification state. See CP1.
     */
    const namespace = credentialNamespace(identifier);
    const presented = await loadCredential(namespace, IDENTIFIER_SCOPE);

    const res = await api.post<LoginResult>('/auth/login', {
      identifier: identifier.trim(),
      password,
      deviceCredential: { ...deviceMeta(), ...(presented ?? {}) },
    });

    /*
     * Ambiguous, and the server says so instead of guessing. Nothing is stored
     * and nobody is signed in yet: the caller shows the shops and comes back
     * through `chooseAccount`. The namespace is carried in the closure of that
     * call rather than in state, so a half-finished attempt leaves nothing
     * behind if the screen is abandoned.
     */
    if (isAccountChoice(res)) {
      pendingNamespace.current = namespace;
      return res;
    }

    // An unfinished registration (docs/132): nobody is signed in; the caller takes them to the code screen.
    if (isVerifyContact(res)) return res;

    await establish(res, namespace);
    return null;
  };

  const chooseAccount = async (choice: AccountChoice, accountRef: string) => {
    const namespace = pendingNamespace.current;
    if (!namespace) throw new Error('No sign-in is waiting for a shop to be chosen.');

    const res = await api.post<AuthResponse>('/auth/choose-account', {
      continuationToken: choice.continuationToken,
      accountRef,
      deviceCredential: { ...deviceMeta(), ...((await loadCredential(namespace, IDENTIFIER_SCOPE)) ?? {}) },
    });

    pendingNamespace.current = null;
    await establish(res, namespace);
  };

  /**
   * Everything that happens once the server has issued tokens — shared by the
   * direct sign-in and the shop chooser, so the rarer path cannot drift away
   * from the common one.
   */
  const establish = async (res: AuthResponse, namespace: string) => {
    // A new identity starts from an empty cache, whatever the last session left (an expiry signs out without signOut).
    queryClient.clear();
    // Nor does it see the last account's queue for a moment before its own is opened (D161).
    const held = useQueue.getState().scope;
    if (held && (held.userId !== res.user.id || held.companyId !== res.user.companyId)) useQueue.getState().reset();
    await setItem(TOKEN_KEYS.ACCESS_TOKEN, res.accessToken);
    await setItem(TOKEN_KEYS.REFRESH_TOKEN, res.refreshToken);
    await setItem(TOKEN_KEYS.USER, JSON.stringify(res.user));
    await setItem(SESSION_NAMESPACE_KEY, namespace);

    /*
      Still remembered, but no longer to sign in with — nobody types it now.
      It stays because other surfaces show it as support information, and
      because it keys nothing secret.
    */
    await rememberStoreId(res.user.publicStoreId);

    if (res.device) {
      // Newly enrolled: keep its secret under the identifier namespace, so the
      // next sign-in with the same identifier is recognised.
      await saveCredential(namespace, IDENTIFIER_SCOPE, {
        deviceId: res.device.deviceId,
        deviceSecret: res.device.deviceSecret,
      });
    }

    // Now that the login is known, retire any pre-3.2 key for it. It can never
    // be presented again, and leaving it would be dead credential material.
    await clearLegacyCredential(res.user.login);
    // Somebody just signed in on this phone: the one moment the app may offer notifications (D225).
    usePushOffer.getState().signedIn();
    setUser(res.user);
  };

  /**
   * Adopt the session a completed registration returned.
   *
   * Registration ends with an ordinary session — the same kind a password
   * sign-in produces — so the only difference here is where the tokens came
   * from. The password is NOT replayed to obtain them, and is not kept.
   *
   * The user record is then read from `/auth/me` rather than trusted from the
   * completion response, so the identity the app shows is one the server has
   * just confirmed against the stored session.
   *
   * A new identity starts clean, as a sign-in does (`establish`): no cache, no
   * queue and no branch left by whoever used this phone before — a business
   * created a moment ago has no branch chosen here yet — and no device
   * credential namespace, because none was enrolled for this session (the next
   * password sign-in enrols one). A deletion of the new account must never
   * forget somebody else's device.
   */
  const adoptSession = async (tokens: { accessToken: string; refreshToken: string }) => {
    queryClient.clear();
    // Before the first request, so nothing is sent under another business's branch.
    branch.clear();
    await setItem(TOKEN_KEYS.ACCESS_TOKEN, tokens.accessToken);
    await setItem(TOKEN_KEYS.REFRESH_TOKEN, tokens.refreshToken);

    const me = await api.get<AuthUser>('/auth/me');
    const held = useQueue.getState().scope;
    if (held && (held.userId !== me.id || held.companyId !== me.companyId)) useQueue.getState().reset();
    await setItem(TOKEN_KEYS.USER, JSON.stringify(me));
    await deleteItem(SESSION_NAMESPACE_KEY);
    await rememberStoreId(me.publicStoreId);
    usePushOffer.getState().signedIn();
    setUser(me);
    return me;
  };

  const refreshUser = async () => {
    const me = await api.get<AuthUser>('/auth/me');
    await setItem(TOKEN_KEYS.USER, JSON.stringify(me));
    setUser(me);
  };

  const forgetDeletedLogin = async () => {
    const namespace = await getItem(SESSION_NAMESPACE_KEY);
    if (namespace) await clearCredential(namespace, IDENTIFIER_SCOPE);
    // The pre-CP3 credential keyed by the shop and the login, where one is still kept.
    if (user) await clearCredential(user.publicStoreId, user.login);
    await deleteItem(SESSION_NAMESPACE_KEY);
  };

  const signOut = async () => {
    // First, while the session still works: this phone stops receiving this person's notifications (D225).
    await unregisterThisPhone().catch(() => undefined);
    try {
      const refreshToken = await getItem(TOKEN_KEYS.REFRESH_TOKEN);
      if (refreshToken) await api.post('/auth/logout', { refreshToken });
    } catch {
      /* ignore */
    }
    // Remove SESSION material only (access + refresh). The device credential is
    // deliberately KEPT: logout told the server to set `reverifyRequired` on
    // THIS device, and that flag only means something if the next sign-in
    // presents the same device to re-verify (Stage 4). Clearing it here would
    // abandon the device and make the flag vestigial. The credential is not a
    // session — it proves "same phone", not "signed in" — and it is keyed per
    // login, so it is useless to anyone who cannot also enter this login's
    // password. It is forgotten only when the server fails it closed (signIn).
    await clearSession();
    branch.clear();
    usePermissionStore.getState().clear();
    /*
     * Any report still in the cache goes too. An exported CSV is the shop's
     * profit and its debts as plain text, and leaving one behind after somebody
     * signs out leaves it for whoever signs in next.
     */
    clearExports();
    /*
     * Everything read under this session goes with it: a cached exchange carries the customer's full number for a
     * holder of agent.customer.reveal, and the next person to sign in on a shared counter phone must not be shown it
     * — nor the previous company's providers, positions or reports — while their own read is on its way.
     */
    queryClient.clear();
    /*
     * And the offline queue in memory — its items and its scope (D161): the next person on a shared counter phone
     * never sees the previous person's exchanges, and nothing more is sent under the session that ended. The file
     * stays on the device, opened again only by the same person in the same company and branch.
     */
    useQueue.getState().reset();
    setUser(null);
  };

  /**
   * Resolve permissions once a user and a branch are both known.
   *
   * Roles are assigned per branch, so this re-runs on every branch switch —
   * a manager of one branch may be an employee in another. The store skips
   * redundant loads itself.
   */
  const branchId = branch.branchId;
  useEffect(() => {
    if (!user || !branchId) {
      // No branch selected (signed out, or switching) — grant nothing.
      usePermissionStore.getState().clear();
      return;
    }
    void usePermissionStore.getState().load(branchId);
    // The branch's activity is read off the entitlement (D156): a switch reads it again, as it reads the role.
    void queryClient.invalidateQueries({ queryKey: qk.entitlement() });
  }, [user, branchId, queryClient]);

  /**
   * Re-resolve permissions when the app comes back to the foreground.
   *
   * A role can change while the app is open — an Owner promotes someone, or a
   * migration reshapes roles. The server always enforces the current truth, so
   * a stale client cannot grant anything it should not; but it can show the
   * wrong screen set until the next branch switch, which reads as the app being
   * broken. Refreshing on resume keeps what is shown honest.
   */
  useEffect(() => {
    if (!user || !branchId) return;
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void usePermissionStore.getState().refresh(branchId);
        // An activity confirmed on the website while the app was in the background shows on this resume, not the next day's.
        void queryClient.invalidateQueries({ queryKey: qk.entitlement() });
      }
    });
    return () => sub.remove();
  }, [user, branchId, queryClient]);

  /**
   * And while there is no branch — a closed business never gets as far as
   * choosing one — the business's access is read again on every return, so a
   * free trial its Owner started on the website opens the app on the way back,
   * without Check again; and the closed screen's word on the trial's setup
   * instructions is read fresh with it.
   */
  useEffect(() => {
    if (!user || branchId) return;
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void queryClient.invalidateQueries({ queryKey: qk.entitlement() });
      }
    });
    return () => sub.remove();
  }, [user, branchId, queryClient]);

  /**
   * The offline queue follows the session (Milestone J).
   *
   * Placed here because the queue's identity IS the session: one file per
   * user, company and branch, so a shared counter phone never shows one
   * employee another's unsent work, and nothing can replay under a company it
   * was not created in.
   */
  useSyncEngine({
    companyId: user?.companyId ?? null,
    branchId: branch.branchId ?? null,
    userId: user?.id ?? null,
  });

  useProtectedRoute(user, bootstrapping, branch.branchId);

  return <AuthContext.Provider value={{ user, bootstrapping, signIn, chooseAccount, signOut, forgetDeletedLogin, adoptSession, refreshUser }}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}

/**
 * Restored-session device handling on launch (F1 Stage 3.2). We now know the
 * user's Store ID from `/auth/me`, so:
 *
 *  1. Migrate a pre-3.2 login-only credential into the company-scoped key — a
 *     safe migration because the Store ID comes from the user's OWN session, so
 *     it can never land in another company's namespace (write-before-delete,
 *     one-time, idempotent).
 *  2. If there is still no scoped credential, adopt the device for this
 *     pre-Stage-3 session (bind it once to a legacy-trusted device).
 *
 * Best-effort: if it fails — offline, server busy — the session keeps working
 * and the next launch tries again. Losing the network never costs a session,
 * and none of this asks for OTP or re-verification.
 */
async function onRestoredSession(me: AuthUser): Promise<void> {
  try {
    const storeId = me.publicStoreId;
    await migrateLegacyCredential(storeId, me.login);
    if (await loadCredential(storeId, me.login)) return; // has a scoped credential now
    const res = await api.post<{ deviceId: string; deviceSecret?: string }>('/devices/adopt', deviceMeta());
    if (res.deviceSecret) {
      await saveCredential(storeId, me.login, { deviceId: res.deviceId, deviceSecret: res.deviceSecret });
    }
  } catch {
    /* offline or transient — the session is untouched; try again next launch */
  }
}

/** Redirect based on auth + branch state: login → select-branch → tabs. */
function useProtectedRoute(user: AuthUser | null, bootstrapping: boolean, branchId: string | null) {
  const segments = useSegments();
  const router = useRouter();
  /*
   * The server's word on whether the operational app is open to this shop.
   * Pending, suspended, cancelled and rejected close it: every read behind
   * the tabs — the branch list included — would answer 403, so the state
   * screen is shown instead, before any branch is chosen. Asked only once
   * there is a session; decided by the server, never by a date on the phone.
   */
  const pathname = usePathname();
  const entitlement = useEntitlement(Boolean(user) && !bootstrapping);
  const closed = Boolean(user) && entitlement.data !== undefined && !entitlement.data.canRead;
  // Readable but closed to business writes (the period and its grace are over): a screen that only writes is not offered.
  const readOnly = Boolean(user) && entitlement.data !== undefined && entitlement.data.canRead && !entitlement.data.canWrite;
  // Known only once the server answered: a guess never redirects anybody.
  const activity = entitlement.data !== undefined && branchId ? branchActivity(entitlement.data, branchId) : null;

  useEffect(() => {
    // The decision is pure and tested (`lib/navigation/entry.ts`): nobody is left on the splash or a redirect.
    const target = entryRoute({ bootstrapping, signedIn: Boolean(user), branchChosen: Boolean(branchId), closed, readOnly, segment: segments[0], pathname, activity });
    if (target) router.replace(target as never);
  }, [user, bootstrapping, branchId, segments, pathname, router, closed, readOnly, activity]);
}
