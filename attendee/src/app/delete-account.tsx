import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { messageFor } from '@/api/client';
import { accountDeletionCheck, sendDeletionCode } from '@/api/endpoints';
import type { AccountDeletionCheck } from '@/api/types';
import { useSession, useToken } from '@/auth/session';
import { confirmAndDelete, prove, ticketsTitle } from '@/lib/deleteAccount';
import { Header } from '@/ui/bits';
import { Button } from '@/ui/Button';
import { Field } from '@/ui/Field';
import { Icon, type IconName } from '@/ui/Icon';
import { Container } from '@/ui/layout';
import { haptic, Skeleton } from '@/ui/motion';
import { SwitchLine } from '@/ui/SwitchLine';
import { Text } from '@/ui/Text';
import { colors, space } from '@/ui/theme';

const SUPPORT = 'https://eventsli.com/contact';

/**
 * Delete account (2026-12-04) — Apple App Review 5.1.1(v), from Settings.
 *
 *   What goes / what stays   the server's own lists (the words the database
 *                            function enacts)
 *   Upcoming tickets         their own tick-box: they stay valid
 *   Confirm it's you         the password — or a code emailed to the
 *                            account's address, the only way for a
 *                            Google-only account. A signed-in phone alone
 *                            cannot delete the account (owner, 2026-12-04).
 *   Delete my account        then a last "Delete for good?" dialog.
 *
 * An organizer, admin or sponsor/vendor owner is told why it cannot be done
 * here, with a way to support.
 */
export default function DeleteAccount() {
  const token = useToken();
  const q = useQuery({
    queryKey: ['account-deletion'],
    queryFn: () => accountDeletionCheck(token!),
    enabled: Boolean(token),
    staleTime: 0,
  });

  return (
    <KeyboardAvoidingView style={styles.root} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Header title="Delete account" />
      <ScrollView contentContainerStyle={{ paddingBottom: space.xxl * 2 }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <Container style={{ gap: space.xl, paddingTop: space.sm }}>
          {!token ? (
            <Text variant="body" color={colors.muted}>Sign in to delete your account.</Text>
          ) : q.isLoading ? (
            <View style={{ gap: space.md }}><Skeleton height={120} round={18} /><Skeleton height={160} round={18} /></View>
          ) : q.error || !q.data ? (
            <View style={{ gap: space.md }}>
              <Text variant="body" color={colors.muted}>{messageFor(q.error)}</Text>
              <Button label="Try again" variant="soft" onPress={() => { void q.refetch(); }} />
            </View>
          ) : !q.data.canDelete ? (
            <Blocked message={q.data.blockerMessage} />
          ) : (
            <Form token={token} check={q.data} />
          )}
        </Container>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function Blocked({ message }: { message: string | null }) {
  return (
    <View style={styles.card}>
      <View style={styles.badIcon}><Icon name="alert" size={24} color={colors.accent} /></View>
      <Text variant="title" accessibilityRole="header">Can’t delete this account here</Text>
      <Text variant="body" color={colors.muted}>{message || 'Contact support and we will close it for you.'}</Text>
      <Button label="Contact support" variant="dark" onPress={() => { void WebBrowser.openBrowserAsync(SUPPORT); }} />
    </View>
  );
}

function Form({ token, check: initial }: { token: string; check: AccountDeletionCheck }) {
  const [check, setCheck] = useState(initial);
  const hasPassword = Boolean(check.verification?.hasPassword);
  const [mode, setMode] = useState<'password' | 'code'>(hasPassword ? 'password' : 'code');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [codeSentTo, setCodeSentTo] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [keepTickets, setKeepTickets] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [proof, setProof] = useState<string | null>(null);

  const upcoming = check.upcomingTickets > 0;
  const proofTyped = mode === 'password' ? password.length > 0 : code.replace(/\D/g, '').length === 6;
  const ready = (proof || proofTyped) && (!upcoming || keepTickets) && !busy;

  async function emailCode() {
    setSending(true);
    setError(null);
    try {
      const r = await sendDeletionCode(token);
      haptic.success();
      setCodeSentTo(r.to ?? check.verification?.codeTo ?? 'your email');
    } catch (err) {
      haptic.error();
      setError(messageFor(err));
    } finally {
      setSending(false);
    }
  }

  async function go() {
    if (!ready) return;
    setError(null);
    let verificationToken = proof;
    if (!verificationToken) {
      setBusy(true);
      const r = await prove(token, mode === 'password' ? { password } : { code });
      setBusy(false);
      if (!r.ok) { haptic.error(); setError(r.message); return; }
      verificationToken = r.verificationToken;
      setProof(verificationToken);
      setPassword('');
    }
    confirmAndDelete({
      token,
      verificationToken,
      keepTickets: upcoming && keepTickets,
      onBusy: setBusy,
      onDeleted: async () => {
        await useSession.getState().signOut({ remote: false });
        if (router.canDismiss()) router.dismissAll();
        router.replace('/');
      },
      onNewTickets: (c) => { setCheck(c); setKeepTickets(false); },
      onProofExpired: () => { setProof(null); setCode(''); },
    });
  }

  return (
    <>
      <View style={styles.hero}>
        <View style={styles.badIcon}><Icon name="trash" size={26} color={colors.accent} /></View>
        <Text variant="heading" align="center" accessibilityRole="header">Delete your account</Text>
        <Text variant="body" color={colors.muted} align="center">
          This can’t be undone. Read what happens, confirm it’s you, then delete.
        </Text>
      </View>

      <ListCard title="Deleted" icon="trash" lines={check.deletes} />
      <ListCard title="Kept" icon="shield" lines={check.keeps} />

      {upcoming ? (
        <View style={[styles.card, styles.warn]}>
          <Text variant="label" weight="bold">{ticketsTitle(check.upcomingTickets, check.upcomingEvents)}</Text>
          <Text variant="small" color={colors.text}>
            They stay valid after your account is deleted, but will no longer show in this app. Keep the copies in your email — Resend my tickets can still send them.
          </Text>
          <Pressable
            accessibilityRole="checkbox"
            accessibilityState={{ checked: keepTickets }}
            onPress={() => { haptic.select(); setKeepTickets((v) => !v); }}
            style={styles.tick}
          >
            <View style={[styles.box, keepTickets && styles.boxOn]}>{keepTickets ? <Icon name="tick" size={16} color={colors.white} strokeWidth={2.6} /> : null}</View>
            <Text variant="small" weight="semibold" style={{ flex: 1 }}>I understand — delete my account anyway</Text>
          </Pressable>
        </View>
      ) : null}

      <View style={styles.card}>
        <Text variant="title" accessibilityRole="header">Confirm it’s you</Text>
        {proof ? (
          <View style={styles.done}>
            <Icon name="check" size={18} color={colors.success} />
            <Text variant="small" color={colors.success}>Confirmed for the next 10 minutes.</Text>
          </View>
        ) : mode === 'password' ? (
          <>
            <Field label="Your password" secret value={password} onChangeText={(v) => { setPassword(v); setError(null); }}
              autoComplete="current-password" textContentType="password" error={error} />
            <SwitchLine question="Signed up with Google, or forgot it?" action="Email me a code" onPress={() => { setMode('code'); setError(null); }} />
          </>
        ) : (
          <>
            <Text variant="small" color={colors.muted}>
              {codeSentTo
                ? `We sent a 6-digit code to ${codeSentTo}. It works for 10 minutes.`
                : `We will email a 6-digit code to ${check.verification?.codeTo ?? 'the address on your account'}.`}
            </Text>
            {codeSentTo ? (
              <Field label="Code from the email" value={code} onChangeText={(v) => { setCode(v); setError(null); }}
                keyboardType="number-pad" autoComplete="one-time-code" textContentType="oneTimeCode" maxLength={7} error={error} />
            ) : error ? <Text variant="caption" color={colors.danger}>{error}</Text> : null}
            <Button label={codeSentTo ? 'Send a new code' : 'Email me a code'} variant={codeSentTo ? 'soft' : 'dark'} size={codeSentTo ? 'sm' : 'md'}
              busy={sending} onPress={() => { void emailCode(); }} />
            {hasPassword ? <SwitchLine question="Rather use your password?" action="Use password" onPress={() => { setMode('password'); setError(null); }} /> : null}
          </>
        )}
      </View>

      <Button label="Delete my account" icon="trash" busy={busy} disabled={!ready} onPress={() => { void go(); }}
        accessibilityHint="Asks once more before anything is deleted" />
      <Button label="Keep my account" variant="ghost" onPress={() => router.back()} />
    </>
  );
}

function ListCard({ title, icon, lines }: { title: string; icon: IconName; lines: string[] }) {
  return (
    <View style={styles.card}>
      <View style={styles.cardHead}>
        <Icon name={icon} size={18} color={colors.muted} />
        <Text variant="label" weight="bold" accessibilityRole="header">{title}</Text>
      </View>
      {lines.map((l) => (
        <View key={l} style={styles.line}>
          <Text variant="small" color={colors.muted}>•</Text>
          <Text variant="small" color={colors.text} style={{ flex: 1 }}>{l}</Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  hero: { alignItems: 'center', gap: space.sm, paddingTop: space.md },
  badIcon: { width: 56, height: 56, borderRadius: 28, backgroundColor: colors.coral50, alignItems: 'center', justifyContent: 'center' },
  card: { gap: space.sm, padding: space.lg, borderRadius: 18, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.white },
  warn: { backgroundColor: colors.sun100, borderColor: colors.sun100 },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  line: { flexDirection: 'row', gap: space.sm },
  tick: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 44 },
  box: { width: 24, height: 24, borderRadius: 6, borderWidth: 2, borderColor: colors.borderStrong, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.white },
  boxOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  done: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
});
