import { Inter_400Regular } from '@expo-google-fonts/inter/400Regular';
import { Inter_500Medium } from '@expo-google-fonts/inter/500Medium';
import { Inter_600SemiBold } from '@expo-google-fonts/inter/600SemiBold';
import { Inter_700Bold } from '@expo-google-fonts/inter/700Bold';
import { Inter_800ExtraBold } from '@expo-google-fonts/inter/800ExtraBold';
import { IBMPlexSansArabic_400Regular } from '@expo-google-fonts/ibm-plex-sans-arabic/400Regular';
import { IBMPlexSansArabic_500Medium } from '@expo-google-fonts/ibm-plex-sans-arabic/500Medium';
import { IBMPlexSansArabic_600SemiBold } from '@expo-google-fonts/ibm-plex-sans-arabic/600SemiBold';
import { IBMPlexSansArabic_700Bold } from '@expo-google-fonts/ibm-plex-sans-arabic/700Bold';
import { QueryClientProvider } from '@tanstack/react-query';
import { useFonts } from 'expo-font';
import { Stack, type ErrorBoundaryProps } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { useSession } from '@/auth/session';
import { usePendingSignUp } from '@/auth/pending';
import { renderDemoHold, renderDemoMode, renderDemoPendingEmail } from '@/dev/renderDemo';
import { useLang } from '@/lib/i18n';
import { useReservation } from '@/lib/reservation';
import { lockLeftToRight } from '@/lib/ltr';
import { lockPhonesToPortrait } from '@/lib/orientation';
import { listenForPush, openLaunchNotification, registerForPush } from '@/lib/push';
import { queryClient } from '@/lib/queryClient';
import { Button } from '@/ui/Button';
import { DialogHost } from '@/ui/Dialog';
import { LaunchSplash } from '@/ui/LaunchSplash';
import { Logo } from '@/ui/Logo';
import { Text } from '@/ui/Text';
import { colors, space } from '@/ui/theme';

SplashScreen.preventAutoHideAsync().catch(() => undefined);
// English, left to right, even on an Arabic phone (lib/ltr.ts).
lockLeftToRight();
// Phones upright, tablets free to turn (lib/orientation.ts).
lockPhonesToPortrait();

/**
 * The app's frame: fonts, the stored session, push, and the routes each state
 * of the phone may see.
 *
 *   first launch   the welcome screen (Get Started / Sign In)
 *   signed out     everything public — browse, event pages, even checkout as a
 *                  guest — plus sign in / sign up / verify
 *   signed in      the same, plus what is yours: tickets, saved, the inbox
 *
 * SCREENS CHANGE THE SESSION; THE GUARDS NAVIGATE. Signing in drops the
 * sign-in screens, and the stack lands back on whatever was underneath — the
 * event somebody was about to book. A screen that also called router.replace
 * after changing the session built the next screen twice (the check-in app
 * met exactly this on Android; mobile/src/app/_layout.tsx).
 */
export default function RootLayout() {
  const [fontsReady, fontError] = useFonts({
    // One family for the whole app (ui/theme.ts `fonts`, 2026-12-02).
    Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold, Inter_800ExtraBold,
    // Arabic text — organizers' Arabic titles, and Tonight / Event Day in Arabic (2026-12-04).
    IBMPlexSansArabic_400Regular, IBMPlexSansArabic_500Medium, IBMPlexSansArabic_600SemiBold, IBMPlexSansArabic_700Bold,
  });
  const fontsLoaded = fontsReady || Boolean(fontError);
  const hydrated = useSession((s) => s.hydrated);
  const account = useSession((s) => s.account);
  const onboarded = useSession((s) => s.onboarded);
  // The mockup's launch frame, once per launch, over the first screen (ui/LaunchSplash.tsx).
  const [splash, setSplash] = useState(true);
  const endSplash = useCallback(() => setSplash(false), []);

  useEffect(() => {
    void useSession.getState().hydrate();
    // English or Arabic for Tonight and the Event Day page (lib/i18n.ts).
    void useLang.getState().load();
    // The Checkout frame's hold, in a development web render only (dev/renderDemo.ts).
    const demoHold = renderDemoHold();
    if (demoHold) useReservation.getState().start(demoHold);
    const demoEmail = renderDemoPendingEmail();
    if (demoEmail) usePendingSignUp.getState().set(demoEmail, '');
    return listenForPush();
  }, []);

  const ready = fontsLoaded && hydrated;
  useEffect(() => {
    if (!ready) return;
    SplashScreen.hideAsync().catch(() => undefined);
    // The stack is on screen now, so a tap that launched the app can navigate.
    openLaunchNotification();
  }, [ready]);

  // Ask for push once there is an account to send it to.
  const token = account?.token;
  useEffect(() => {
    if (token) void registerForPush(token);
  }, [token]);

  if (!fontsLoaded || !hydrated) return null;

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <QueryClientProvider client={queryClient}>
        <SafeAreaProvider>
          <StatusBar style="dark" />
          <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg }, animation: 'slide_from_right' }}>
            <Stack.Screen name="index" />
            <Stack.Protected guard={!onboarded && !account}>
              <Stack.Screen name="welcome" options={{ animation: 'fade' }} />
            </Stack.Protected>
            <Stack.Protected guard={!account}>
              <Stack.Screen name="sign-in" options={{ presentation: 'modal' }} />
              <Stack.Screen name="sign-up" options={{ presentation: 'modal' }} />
              <Stack.Screen name="verify" options={{ presentation: 'modal' }} />
            </Stack.Protected>
            <Stack.Screen name="(tabs)" />
            <Stack.Screen name="event/[slug]/index" />
            <Stack.Screen name="event/[slug]/tickets" />
            <Stack.Screen name="event/[slug]/seats" />
            <Stack.Screen name="checkout/[reservationId]" />
            <Stack.Screen name="checkout/confirmed" options={{ gestureEnabled: false, animation: 'fade' }} />
            <Stack.Screen name="checkout/offline/[id]" />
            <Stack.Screen name="ticket/[orderId]" />
            {/* The going-out guide (2026-12-04): Tonight, and the Event Day page. */}
            <Stack.Screen name="tonight" />
            <Stack.Screen name="day/[eventId]" />
            <Stack.Screen name="organizer/[slug]" />
            <Stack.Screen name="notifications" />
            <Stack.Screen name="settings" />
            <Stack.Screen name="resend" />
            {/* Post an event from the app (2026-12-05): display-only, always reviewed. */}
            <Stack.Screen name="host/index" />
            <Stack.Screen name="host/new" options={{ presentation: 'modal', gestureEnabled: false }} />
            <Stack.Screen name="city" options={{ presentation: 'modal' }} />
          </Stack>
          {/* The app's own dialog, for every confirm and notice (ui/Dialog.tsx). */}
          <DialogHost />
          {splash ? <LaunchSplash onDone={endSplash} hold={renderDemoMode() === 'splash'} /> : null}
        </SafeAreaProvider>
      </QueryClientProvider>
    </GestureHandlerRootView>
  );
}

/** A screen that throws while drawing: a way back rather than a blank screen. */
export function ErrorBoundary({ retry }: ErrorBoundaryProps) {
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg, justifyContent: 'center', padding: space.xl, gap: space.lg }}>
      <Logo height={28} />
      <Text variant="heading">Something went wrong</Text>
      <Text variant="body" color={colors.muted}>
        This screen could not be shown. Your tickets are safe — try again, or reopen the app.
      </Text>
      <Button label="Try again" onPress={() => { void retry(); }} />
    </View>
  );
}
