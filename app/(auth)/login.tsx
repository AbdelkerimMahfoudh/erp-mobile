import { compactStores } from '../../lib/store-list';
import React, { useCallback, useState } from 'react';
import { displayName } from '../../lib/display-name';
import { Pressable, View } from 'react-native';
import { KeyRound, Users } from 'lucide-react-native';
import { usePressed } from '../../components/ui/use-pressed';
import { useFocusEffect, useRouter } from 'expo-router';
import { APP_SIGNUP_ENABLED } from '../../lib/app-signup';
import { LegalPageButtons } from '../../components/legal/LegalPages';
import { AuthPage } from '../../components/auth/AuthChrome';
import { AuthLanguageSwitch, Button, Card, Field, InlineNotice, Text } from '../../components/ui';
import { useAuth } from '../../hooks/useAuth';
import { ApiError } from '../../lib/api-client';
import { useTranslation } from '../../lib/i18n';
import { identifierKind, looksSubmittable } from '../../lib/identifier';
import { composePhone, DEFAULT_COUNTRY, typedInternational } from '../../lib/phone-input';
import { CountryCodeChooser } from '../../components/PhoneField';
import { forgetContinuation, rememberContinuation } from '../../lib/registration-session';
import type { AccountChoice } from '../../types/api';
import { isVerifyContact } from '../../types/api';
import { classifyLoginFailure, type LoginFailureKind } from '../../lib/sign-in-decision';
import { makeStyles, useColors } from '../../lib/design/theme';
import { pressedOpacity, radius, space, touch } from '../../lib/design/tokens';

/**
 * Signing in.
 *
 * One identifier and a password. Nothing else.
 *
 * The identifier is an **email address or a WhatsApp number** — something the
 * person already knows, rather than a code the product invented and asked them
 * to keep. No Store ID, no branch, no company, no generated personal ID and no
 * username: a shopkeeper should not have to know their business's identifier
 * to reach their own till, and the server works out which shop they belong to
 * from the credential itself.
 *
 * The app deliberately does not try to tell which of the two was typed.
 * Guessing here would let it refuse something the server would have accepted,
 * and the person holding the phone would have no way to argue with it. The
 * server classifies; the screen just sends what was typed.
 *
 * "WhatsApp number" is what a shop calls the number they are reachable on. It
 * is a label, not a claim — nothing here verifies that the number is
 * registered with WhatsApp, because nothing can yet.
 */
export default function Login() {
  const styles = useStyles();
  const { t, language } = useTranslation();
  const router = useRouter();
  const { signIn, chooseAccount } = useAuth();
  const [identifier, setIdentifier] = useState('');
  // Post-Build-4: a number typed here gets the sign-up's country code beside it; an email or a staff ID stays as typed.
  const [country, setCountry] = useState(DEFAULT_COUNTRY);
  const phoneLike = identifierKind(identifier) === 'phone';
  const [password, setPassword] = useState('');
  const [failure, setFailure] = useState<LoginFailureKind | null>(null);
  const [loading, setLoading] = useState(false);
  /*
    Set only when the server says one phone number belongs to a person at more
    than one shop — which it can only know after the password matched. Holding
    it swaps the form for the shop list; it carries no token and expires on its
    own, so an abandoned attempt simply stops working.
  */
  const [choice, setChoice] = useState<AccountChoice | null>(null);

  // Whoever is at sign-in is not in the middle of a code check: a registration left unfinished takes its
  // continuation with it (`lib/registration-session.ts`).
  useFocusEffect(
    useCallback(() => {
      void forgetContinuation();
    }, []),
  );

  const onSubmit = async () => {
    if (loading) return;
    setFailure(null);
    setLoading(true);
    try {
      // Normalised only now, for the request: what the person typed stays as they typed it.
const answer = await signIn(phoneLike ? composePhone(country, identifier) : identifier.trim(), password);
      if (answer && isVerifyContact(answer)) {
        // A registration left before its code (docs/132): finish it on the code screen, as sign-up would have.
        await rememberContinuation(answer.continuation.token);
        setPassword('');
        router.push({ pathname: '/(auth)/verify', params: { destination: answer.verification.destination } } as never);
        return;
      }
      if (answer) setChoice(answer);
    } catch (e) {
      // A fail-closed device error is NEVER auto-recovered here (Stage 3.2): it
      // maps to a blocking verification state, not a silent retry, and the
      // stored credential is left untouched.
      setFailure(
        classifyLoginFailure({
          code: e instanceof ApiError ? e.code : undefined,
          status: e instanceof ApiError ? e.status : undefined,
          isNetworkError: !(e instanceof ApiError),
        }),
      );
    } finally {
      setLoading(false);
    }
  };

  const onChoose = async (accountRef: string) => {
    if (loading) return;
    setFailure(null);
    setLoading(true);
    try {
      await chooseAccount(choice!, accountRef);
    } catch (e) {
      // An expired or refused continuation sends them back to the form rather
      // than leaving a dead list on screen with nothing that works.
      setChoice(null);
      setPassword('');
      setFailure(
        classifyLoginFailure({
          code: e instanceof ApiError ? e.code : undefined,
          status: e instanceof ApiError ? e.status : undefined,
          isNetworkError: !(e instanceof ApiError),
        }),
      );
    } finally {
      setLoading(false);
    }
  };

  const inlineError =
    failure === 'network'
      ? t('auth.error.network')
      : failure === 'auth_failed'
        ? t('auth.error.failed')
        : failure === 'unknown'
          ? t('auth.error.unknown')
          : null;

  const canSubmit = looksSubmittable(identifier) && password.length > 0;

  return (
    <AuthPage
      footer={
        <>
          {/*
            Below the task and apart from it: the way out of a language somebody cannot read, then what the app does
            with a person's information, the terms, help and how deletion works — readable before signing in, in the
            phone's own browser. Pages to read: none leads to a price or a sign-up.
          */}
          <AuthLanguageSwitch />
          <LegalPageButtons />
        </>
      }
    >
      <View style={styles.heading}>
        <Text variant="title" accessibilityRole="header">
          {choice ? t('auth.choose.title') : t('auth.subtitle')}
        </Text>
        <Text variant="caption" tone="tertiary">
          {t('auth.byline')}
        </Text>
      </View>

      {choice ? (
        /*
          The password already matched — every shop listed here is genuinely
          theirs. The alternative the product rules out is asking for a
          Store ID up front, which would put this rare case's cost on
          everybody, every day.
        */
        <Card padding="lg" style={styles.form}>
          <Text variant="label" tone="secondary">
            {t('auth.choose.body')}
          </Text>
          {choice.accounts.map((a) => (
            <Button
              key={a.accountRef}
              title={
                a.tradingName
                  ? displayName({ name: a.tradingName, nameAr: a.tradingNameAr }, language)
                  : a.stores?.length
                    ? compactStores(a.stores, language, t)
                    : displayName({ name: a.companyName, nameAr: a.companyNameAr }, language)
              }
              variant="secondary"
              wrap
              disabled={loading}
              onPress={() => void onChoose(a.accountRef)}
            />
          ))}
          {inlineError ? (
            <Text variant="label" tone="danger" align="center">
              {inlineError}
            </Text>
          ) : null}
          <Button
            title={t('auth.choose.cancel')}
            variant="ghost"
            disabled={loading}
            onPress={() => {
              setChoice(null);
              setPassword('');
            }}
          />
        </Card>
      ) : (
        <>
          {/* The task: one surface, two fields and the one primary action. */}
          <Card padding="lg" style={styles.form}>
            <Field
              label={t('auth.field.identifier')}
              hint={t('auth.field.identifier.hint')}
              /*
                A general keyboard, NOT a phone pad: the same field has to
                accept an email address, and a numeric keyboard would make that
                impossible to type. `email-address` is wrong for the same
                reason in reverse — it would make the number awkward.
              */
              keyboardType="default"
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="username"
              textContentType="username"
              value={identifier}
              onChangeText={setIdentifier}
              leading={phoneLike && !typedInternational(identifier) ? <CountryCodeChooser iso={country} onChange={setCountry} /> : undefined}
            />
            <Field
              label={t('auth.field.password')}
              /* Field renders its own show/hide control for a secure input. */
              secureTextEntry
              autoComplete="current-password"
              textContentType="password"
              value={password}
              onChangeText={setPassword}
              onSubmitEditing={onSubmit}
            />

            {/* Blocking, translated device-verification state. No Continue /
                Retry as new device / Send code action — none of those exist. */}
            {failure === 'device_verification_required' ? (
              <InlineNotice tone="warning" title={t('auth.device.title')}>
                {t('auth.device.body')}
              </InlineNotice>
            ) : inlineError ? (
              <Text variant="label" tone="danger" align="center">
                {inlineError}
              </Text>
            ) : null}

            <Button
              title={t('auth.action.signIn')}
              onPress={onSubmit}
              loading={loading}
              disabled={!canSubmit || loading}
              style={styles.submit}
            />
          </Card>

          {/*
            The other ways in, apart from the sign-in surface so none of them is
            mistaken for it.

            A clear SECONDARY action (restored 2026-10-13). Somebody whose
            business has no account yet has somewhere to go from this screen,
            on this phone: the form is a screen of this app, never a browser,
            and a server that cannot send its code says so before anything
            is saved.
          */}
          <View style={styles.others}>
            {/* Not on iOS (App Store guideline 3.1.1, owner 2026-11-15): there, the app only signs in. */}
            {APP_SIGNUP_ENABLED ? (
              <Button
                title={t('auth.action.createAccount')}
                variant="secondary"
                onPress={() => router.push('/(auth)/register' as never)}
              />
            ) : null}
            {/*
              Who does not sign up here: an employee's account is created by
              the business owner, in Team. One honest sentence, so staff do not
              start a second business by mistake. No price, no link.
            */}
            {/*
              Two tiles side by side (the owner's choice B, 2026-11-15). An Owner whose business the platform created
              (D217): the one-time setup code the platform handed over privately, and a password of their own. The
              employee's own way in (D213): prove the contact the Owner gave, and choose a password. Neither creates a
              business.
            */}
            <View style={styles.links}>
              <WayInTile icon={KeyRound} label={t('auth.action.setup')} testID="auth-setup-tile" onPress={() => router.push('/(auth)/setup' as never)} />
              <WayInTile icon={Users} label={t('auth.action.join')} testID="auth-join-tile" onPress={() => router.push('/(auth)/join' as never)} />
            </View>
            <Text variant="caption" tone="secondary" align="center" style={styles.managed}>
              {t('auth.accounts.managed')}
            </Text>
          </View>
        </>
      )}
    </AuthPage>
  );
}

/** One way in that is not the sign-in form: an icon above its words, the whole tile one button. */
function WayInTile({ icon: Icon, label, testID, onPress }: { icon: typeof Users; label: string; testID: string; onPress: () => void }) {
  const styles = useStyles();
  const colors = useColors();
  const { pressed, pressHandlers } = usePressed();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      testID={testID}
      onPress={onPress}
      {...pressHandlers}
      style={[styles.tile, pressed && { opacity: pressedOpacity }]}
    >
      <Icon size={24} color={colors.text.accent} />
      <Text variant="labelStrong" align="center">
        {label}
      </Text>
    </Pressable>
  );
}

const useStyles = makeStyles((colors) => ({
  heading: {
    gap: space.xs,
  },
  form: {
    gap: space.base,
  },
  submit: {
    marginTop: space.xs,
  },
  others: {
    gap: space.md,
  },
  managed: {
    marginTop: space.xs,
  },
  links: {
    flexDirection: 'row',
    gap: space.sm,
  },
  tile: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
    minHeight: touch.comfortable * 2,
    paddingVertical: space.base,
    paddingHorizontal: space.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border.default,
    backgroundColor: colors.surface.card,
  },
}));
