import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as Application from 'expo-application';
import { LinearGradient } from 'expo-linear-gradient';
import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useEffect, useState } from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, Switch, View } from 'react-native';

import { messageFor } from '@/api/client';
import { notificationSettings, saveNotificationSettings } from '@/api/endpoints';
import { useSession } from '@/auth/session';
import { showDialog } from '@/lib/dialog';
import { countryName } from '@/lib/format';
import { useLang } from '@/lib/i18n';
import { registerForPush } from '@/lib/push';
import { Header, ListGroup, ListRow } from '@/ui/bits';
import { Button } from '@/ui/Button';
import { Icon } from '@/ui/Icon';
import { Container } from '@/ui/layout';
import { Logo } from '@/ui/Logo';
import { haptic } from '@/ui/motion';
import { Text } from '@/ui/Text';
import { colors, fonts, space } from '@/ui/theme';

const SITE = 'https://eventsli.com';

/**
 * One soft colour per kind of row, as a phone's own Settings does — the eye
 * finds "Notifications" by its yellow bell before it reads the word
 * (2026-12-04, owner: Settings "terrible, make it very professional").
 * Pale grounds with deep glyphs, so they stay in the coral/yellow brand.
 */
const TINT = {
  coral: { bg: colors.coral50, fg: colors.accent },
  sun: { bg: colors.sun100, fg: colors.warning },
  green: { bg: colors.successSoft, fg: colors.success },
  sky: { bg: '#e8f0fe', fg: '#1d4ed8' },
  lilac: { bg: '#f0ebfd', fg: '#5b3fc4' },
  grey: { bg: colors.bgSunken, fg: colors.text },
};

/**
 * Settings: who you are on top, then Account / Notifications / Preferences /
 * Support, Log Out, and the version at the foot.
 *
 * The notifications switch reflects the PHONE's permission, because that is
 * the switch that actually decides it. Once the system has been asked and
 * said no, only the system's settings can turn it back on — so that is where
 * the switch sends you, rather than pretending to flip something it cannot.
 *
 * The app is English and light only (the owner's decision for 1.0), and
 * Appearance is left out. Language (2026-12-04) picks English or Arabic for
 * the two screens that speak both, Tonight and Event Day, and says so.
 */
/**
 * NEWS & OFFERS (2026-12-02). Notifications about the person's own tickets
 * need no yes; promotions do (Apple's App Review Guideline 4.5.4): off until
 * they turn this on, and off again whenever they like. The words under the
 * switch are the consent they are giving.
 */
function OffersRow({ token }: { token: string }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['notification-settings'], queryFn: () => notificationSettings(token), staleTime: 60_000 });
  const save = useMutation({
    mutationFn: (offers: boolean) => saveNotificationSettings(token, offers),
    onSuccess: (r) => { qc.setQueryData(['notification-settings'], (old: object | undefined) => ({ ...(old || {}), offers: r.offers })); },
    // Said, never a silent flip back (review, 2026-12-02).
    onError: (err) => {
      haptic.error();
      showDialog({ title: 'Not saved', body: `${messageFor(err)} Your choice was not changed.`, icon: 'alert' });
    },
  });
  const on = save.isPending ? Boolean(save.variables) : Boolean(q.data?.offers);
  return (
    <ListRow
      icon="gift"
      tint={TINT.coral}
      label="News & offers"
      sub="New events and offers from Eventsli and organizers. Turn off any time."
      right={(
        <Switch
          value={on}
          disabled={q.isLoading || save.isPending}
          onValueChange={(v) => { haptic.select(); save.mutate(v); }}
          trackColor={{ true: colors.accent, false: colors.borderStrong }}
          thumbColor={colors.white}
          accessibilityLabel="News and offers notifications"
          accessibilityHint="New events, offers and news from Eventsli and organizers"
        />
      )}
    />
  );
}

/** The person, on the brand's night card — or, signed out, the way in. */
function ProfileCard() {
  const user = useSession((s) => s.account?.user);
  if (!user) {
    return (
      <LinearGradient colors={[colors.night, '#3a1420']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.profile}>
        <View style={styles.signedOutTop}>
          <View style={[styles.avatar, styles.avatarGhost]}><Icon name="user" size={26} color={colors.white} /></View>
          <View style={{ flex: 1, gap: 2 }}>
            <Text variant="title" color={colors.white}>Sign in to Eventsli</Text>
            <Text variant="small" color={colors.onDarkMuted}>Your tickets, saved events and alerts — on every phone.</Text>
          </View>
        </View>
        <View style={styles.signedOutActions}>
          <Button label="Sign In" variant="highlight" size="sm" onPress={() => router.push('/sign-in')} style={{ flex: 1 }} />
          <Button label="Create account" variant="onDark" size="sm" onPress={() => router.push('/sign-up')} style={{ flex: 1 }} />
        </View>
      </LinearGradient>
    );
  }
  const name = user.fullName?.trim();
  const initials = (name || user.email || '?').split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${name || user.email}. Manage your account`}
      onPress={() => { void WebBrowser.openBrowserAsync(`${SITE}/account`); }}
      style={({ pressed }) => (pressed ? { opacity: 0.85 } : null)}>
      <LinearGradient colors={[colors.night, '#3a1420']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[styles.profile, styles.profileRow]}>
        <View style={styles.avatar}><Text style={styles.initials} color={colors.onHighlight}>{initials}</Text></View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="title" color={colors.white} numberOfLines={1}>{name || 'Your account'}</Text>
          <Text variant="small" color={colors.onDarkMuted} numberOfLines={1}>{user.email}</Text>
          <Text variant="caption" weight="semibold" color={colors.onDark} style={{ marginTop: 4 }}>Manage account ›</Text>
        </View>
      </LinearGradient>
    </Pressable>
  );
}

export default function Settings() {
  const account = useSession((s) => s.account);
  const city = useSession((s) => s.city);
  const lang = useLang((s) => s.lang);
  const nearHidden = useSession((s) => s.nearHidden);
  const [pushOn, setPushOn] = useState<boolean | null>(null);

  useEffect(() => {
    Notifications.getPermissionsAsync().then((p) => setPushOn(p.granted)).catch(() => setPushOn(false));
  }, []);

  async function togglePush() {
    const p = await Notifications.getPermissionsAsync();
    if (p.granted || !p.canAskAgain) {
      void Linking.openSettings();
      return;
    }
    if (account) await registerForPush(account.token);
    setPushOn((await Notifications.getPermissionsAsync()).granted);
  }

  // The app's own dialog, not Android's system alert (ui/Dialog.tsx, 2026-12-02).
  const logOut = () => {
    showDialog({
      title: 'Log out?',
      body: 'Your tickets stay safe in your account. Sign in again to see them on this phone.',
      icon: 'exit',
      actions: [
        { label: 'Log Out', style: 'destructive', onPress: () => { void useSession.getState().signOut(); router.back(); } },
        { label: 'Cancel', style: 'cancel' },
      ],
    });
  };

  const version = Application.nativeApplicationVersion ?? '1.0.0';
  const build = Application.nativeBuildVersion;

  return (
    <View style={styles.root}>
      <Header title="Settings" />
      <ScrollView contentContainerStyle={{ paddingBottom: space.xxl }} showsVerticalScrollIndicator={false}>
        <Container style={{ gap: space.xl, paddingTop: space.sm }}>
          <ProfileCard />

          {account ? (
            <ListGroup title="Account">
              <ListRow icon="user" tint={TINT.sky} label="Account information" sub="Name, email and password" onPress={() => { void WebBrowser.openBrowserAsync(`${SITE}/account`); }} />
              <ListRow icon="mail" tint={TINT.lilac} label="Resend my tickets" sub="Get your tickets by email again" onPress={() => router.push('/resend')} />
              <ListRow
                icon="trash"
                tint={TINT.coral}
                danger
                label="Delete account"
                sub="Remove your account and personal details"
                onPress={() => { haptic.select(); router.push('/delete-account'); }}
              />
            </ListGroup>
          ) : null}

          <ListGroup title="Notifications">
            <ListRow
              icon="bell"
              tint={TINT.sun}
              label="Push notifications"
              sub={pushOn ? 'Ticket updates and event-day reminders' : 'Off — you may miss changes to your events'}
              right={(
                <Switch
                  value={Boolean(pushOn)}
                  onValueChange={() => { haptic.select(); void togglePush(); }}
                  trackColor={{ true: colors.accent, false: colors.borderStrong }}
                  thumbColor={colors.white}
                  accessibilityLabel="Push notifications"
                />
              )}
            />
            {account ? <OffersRow token={account.token} /> : null}
          </ListGroup>

          <ListGroup title="Preferences">
            {/* "Not now" on Home hid the Near You card for good with no way back
                (2026-12-04, owner: "the events near me section disappeared"). */}
            <ListRow
              icon="locate"
              tint={TINT.coral}
              label="Events near you on Home"
              right={(
                <Switch
                  value={!nearHidden}
                  onValueChange={(v) => { haptic.select(); void useSession.getState().setNearHidden(!v); }}
                  trackColor={{ true: colors.accent, false: colors.borderStrong }}
                  thumbColor={colors.white}
                  accessibilityLabel="Show events near you on Home"
                />
              )}
            />
            <ListRow icon="pin" tint={TINT.green} label="Location" detail={city ? `${city.city}, ${countryName(city.country)}` : 'Everywhere'} onPress={() => router.push('/city')} />
            <ListRow icon="globe" tint={TINT.sky} label="Language" sub="Tonight and Event Day pages" detail={lang === 'ar' ? 'العربية' : 'English'}
              onPress={() => showDialog({
                title: 'Language', icon: 'globe', tone: 'neutral',
                body: 'Tonight and your Event Day pages can be read in English or Arabic. The rest of the app is in English for now.',
                actions: [
                  { label: 'English', onPress: () => useLang.getState().set('en') },
                  { label: 'العربية', onPress: () => useLang.getState().set('ar') },
                  { label: 'Cancel', style: 'cancel' },
                ],
              })} />
          </ListGroup>

          <ListGroup title="Support">
            <ListRow icon="help" tint={TINT.grey} label="Help & support" onPress={() => { void WebBrowser.openBrowserAsync(`${SITE}/contact`); }} />
            <ListRow icon="shield" tint={TINT.grey} label="Privacy policy" onPress={() => { void WebBrowser.openBrowserAsync(`${SITE}/privacy`); }} />
            <ListRow icon="fileText" tint={TINT.grey} label="Terms of service" onPress={() => { void WebBrowser.openBrowserAsync(`${SITE}/terms`); }} />
            <ListRow icon="info" tint={TINT.grey} label="About Eventsli" onPress={() => { void WebBrowser.openBrowserAsync(SITE); }} />
          </ListGroup>

          {account ? (
            <Pressable accessibilityRole="button" accessibilityLabel="Log out" onPress={logOut}
              style={({ pressed }) => [styles.logOut, pressed && { opacity: 0.6 }]}>
              <Icon name="exit" size={20} color={colors.accent} />
              <Text variant="label" weight="semibold" color={colors.accent}>Log Out</Text>
            </Pressable>
          ) : null}

          <View style={styles.foot}>
            <View style={{ opacity: 0.55 }}><Logo height={22} /></View>
            <Text variant="caption" color={colors.subtle}>Version {version}{build ? ` (${build})` : ''}</Text>
          </View>
        </Container>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  profile: { borderRadius: 20, padding: space.lg, overflow: 'hidden' },
  profileRow: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  avatar: { width: 60, height: 60, borderRadius: 30, backgroundColor: colors.highlight, alignItems: 'center', justifyContent: 'center' },
  avatarGhost: { backgroundColor: 'rgba(255,255,255,0.12)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.25)' },
  initials: { fontFamily: fonts.bold, fontSize: 22, lineHeight: 28, letterSpacing: -0.3 },
  signedOutTop: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  signedOutActions: { flexDirection: 'row', gap: space.sm, marginTop: space.lg },
  logOut: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.sm, minHeight: 52, borderRadius: 16, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.white },
  foot: { alignItems: 'center', gap: space.xs, paddingTop: space.sm },
});
