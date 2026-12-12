import '../global.css';
import React, { useEffect } from 'react';
import { Platform, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Stack, ThemeProvider as NavigationThemeProvider, DefaultTheme } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import * as SplashScreen from 'expo-splash-screen';
import { CloudOff } from 'lucide-react-native';
import { AuthProvider } from '../hooks/useAuth';
import { DialogHost, ToastHost } from '../components/overlay';
import { EmptyState, OfflineBanner } from '../components/ui';
import { TestBusinessBanner } from '../components/ui/TestBusinessBanner';
import { ActingOwnerBanner } from '../components/ui/ActingOwnerBanner';
import { RenewalReminderBanner } from '../components/ui/RenewalReminderBanner';
import { PushBridge } from '../components/notifications/PushBridge';
import { BrandIntro, skipBrandIntro } from '../components/brand/DukanMark';
import { API_ORIGIN_REFUSAL } from '../constants/config';
import { headerBackFor } from '../components/navigation/HeaderBack';
import { BACK_PARENTS, routeOfName } from '../lib/navigation/back';
import { refuseBrowser } from '../lib/navigation/no-browser';
import { ApplePurchaseObserver } from '../components/billing/ApplePurchaseObserver';
import { AccessForegroundRefresh } from '../components/billing/AccessForegroundRefresh';
import { useI18n, useTranslation } from '../lib/i18n';
import { ThemeProvider, useColors, useTheme } from '../lib/design/theme';

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 30_000, retry: 1, refetchOnWindowFocus: false } },
});

/*
 * Keep the native splash up until we know what the app should look like.
 *
 * Both the language and the theme are read from async storage, so there is a
 * real gap between the first frame being possible and it being *correct*.
 * Without this the app paints a light screen, then flips to dark a moment
 * later — the flash the brief rules out. Holding the splash is the only way to
 * have no frame at all rather than a wrong one.
 *
 * Failures are swallowed: on web there is no native splash, and an app that
 * refused to start because it could not hide a splash screen would be a far
 * worse bug than the flash this prevents.
 */
void SplashScreen.preventAutoHideAsync().catch(() => {});

// Before any screen exists: nothing in the app opens an address outside it (lib/navigation/no-browser.ts).
refuseBrowser();

export default function RootLayout() {
  return (
    <ThemeProvider>
      <AppShell />
    </ThemeProvider>
  );
}

/**
 * Everything below the theme, so it may read the palette.
 *
 * Split out because `useColors` has to run inside `ThemeProvider`, and a
 * provider cannot consume its own context.
 */
function AppShell() {
  const colors = useColors();
  const { isDark, ready: themeReady } = useTheme();
  const ready = useI18n((s) => s.ready);
  const hydrate = useI18n((s) => s.hydrate);
  const { t } = useTranslation();

  useEffect(() => {
    void hydrate();
  }, [hydrate]);

  const booted = ready && themeReady;

  useEffect(() => {
    if (booted) void SplashScreen.hideAsync().catch(() => {});
  }, [booted]);

  // Hold the tree until BOTH the language and the theme resolve. Rendering
  // first would flash English at an Arabic user and a light screen at somebody
  // who chose dark, and would mount components before the layout direction is
  // known. The splash is still up, so this frame is not seen on a device.
  if (!booted) {
    return <View style={{ flex: 1, backgroundColor: colors.surface.canvas }} />;
  }

  /*
   * A release built without its https API (docs/48 control 19): nothing in it may reach a server — it would be a
   * development address or clear text — so it says so here, before sign-in, instead of failing every screen.
   */
  if (API_ORIGIN_REFUSAL) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', backgroundColor: colors.surface.canvas }}>
        <EmptyState icon={CloudOff} title={t('release.originRefused.title')} body={t('release.originRefused.body')} />
      </View>
    );
  }

  /*
   * The navigator paints its OWN background, from React Navigation's theme —
   * not from any style a screen sets. Left alone it is `rgb(242,242,242)`, a
   * light grey behind every screen in the app, which made dark mode look
   * broken even where every element on top of it was correct. It was invisible
   * in the token audit precisely because it is not in our token layer.
   *
   * Derived from our palette rather than React Navigation's own DarkTheme, so
   * there is still exactly one source of truth for colour. `@react-navigation/
   * native` is expo-router's own dependency and its theming API — nothing new
   * was added to use it.
   */
  const navigationTheme = {
    ...DefaultTheme,
    dark: isDark,
    colors: {
      ...DefaultTheme.colors,
      primary: colors.text.accent,
      background: colors.surface.canvas,
      card: colors.surface.card,
      text: colors.text.primary,
      border: colors.border.subtle,
      notification: colors.intent.danger.solid,
    },
  };

  return (
    <GestureHandlerRootView
      style={{ flex: 1, backgroundColor: colors.surface.canvas }}
      // The first touch skips the launch intro forward and still reaches what it touched (never claimed here).
      onStartShouldSetResponderCapture={() => {
        skipBrandIntro();
        return false;
      }}
    >
      <NavigationThemeProvider value={navigationTheme}>
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          {/*
            Light glyphs on a dark app, dark glyphs on a light one. Getting this
            wrong is the one theming mistake that makes the clock and battery
            genuinely unreadable rather than merely ugly.
          */}
          <StatusBar style={isDark ? 'light' : 'dark'} />
          {/*
            Mounted once, above every screen. It renders nothing while the
            server is reachable, so it costs no layout in the normal case — and
            when it does appear it pushes content down rather than covering it,
            because a banner that hides what it warns about is worse than none.
          */}
          <OfflineBanner />
          {/* A test business, said on every signed-in screen (D217); nothing for any other business. */}
          <TestBusinessBanner />
          {/* The person appointed Acting Owner, while it is in force (D225). */}
          <ActingOwnerBanner />
          {/* iOS: Apple purchases StoreKit still holds are delivered and finished once the server has them (docs/123). */}
          <ApplePurchaseObserver />
          <AccessForegroundRefresh />
          {/* The Owner's 3/2/1-day reminder before access ends (owner, 2026-11-05): the server's count, no link. */}
          <RenewalReminderBanner />
          {/*
            The back-swipe is the native stack's own gesture, and on iOS it
            belongs to UINavigationController's push transition. Naming an
            `animation` replaces that transition with a custom one and takes the
            interactive pop gesture with it — the screens still slide, so the app
            looks right while the swipe every iPhone user reaches for does
            nothing. Letting iOS use its own transition is what brings it back.

            Android keeps the explicit slide: it has no edge-swipe to lose, and
            the system back button is unaffected either way.
          */}
          <Stack
            screenOptions={({ route, navigation }) => ({
              /*
                Every child route has the header, in every state — loading and
                errors included — so its back arrow is always there; the tabs,
                the signed-out group and the entry flows keep none. With history
                the native arrow stays (and with it the swipe); without it — a
                notification, a deep link, a cold start — ours goes to the
                route's logical parent (lib/navigation/back.ts). A screen names
                its own title; until it does, the header has none.
              */
              headerShown: routeOfName(route.name) in BACK_PARENTS,
              title: '',
              headerLeft: headerBackFor(routeOfName(route.name), route.params as Record<string, unknown> | undefined, navigation),
              /*
                The back button is the arrow alone. iOS otherwise labels it with
                the previous screen's title, and a tab screen's parent is the
                `(tabs)` route group — so detail screens opened from a tab read
                "‹ (tabs)", a file name, in every language. The system still
                announces the control as "Back" to VoiceOver.
              */
              headerBackButtonDisplayMode: 'minimal',
              animation: Platform.OS === 'ios' ? 'default' : 'slide_from_right',
              gestureEnabled: true,
              // The navigator draws the gap between screens during a
              // transition; left unset it is white, which flashes on every
              // push in dark mode.
              contentStyle: { backgroundColor: colors.surface.canvas },
            })}
          >
            <Stack.Screen name="(auth)" />
            <Stack.Screen name="select-branch" />
            <Stack.Screen name="(tabs)" />
          </Stack>
          {/* Above the navigator so overlays survive screen transitions. */}
          <ToastHost />
          <DialogHost />
          {/* Push on the phone: registration, the one-time offer after sign-in, and a tapped push (D225). */}
          <PushBridge />
        </AuthProvider>
      </QueryClientProvider>
      </NavigationThemeProvider>
      {/*
        The launch's first moment, once: the native splash is static, and this takes over from it with the same mark at
        the same place on the same colour, then animates and goes (components/brand/DukanMark.tsx).
      */}
      <BrandIntro />
    </GestureHandlerRootView>
  );
}
