import * as Device from 'expo-device';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';

import { messageFor } from '@/api/client';
import { login, resendVerification, verifyEmail } from '@/api/endpoints';
import { usePendingSignUp } from '@/auth/pending';
import { useSession } from '@/auth/session';
import { Header } from '@/ui/bits';
import { Button } from '@/ui/Button';
import { Icon } from '@/ui/Icon';
import { Text } from '@/ui/Text';
import { colors, fonts, space } from '@/ui/theme';

/**
 * The 6-digit code from the email (POST /auth/verify-email), then the sign-in
 * it was standing in front of. The pending password is dropped either way
 * when this screen goes.
 */
export default function Verify() {
  const email = usePendingSignUp((s) => s.email);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // A code was just sent, so the next one waits a moment.
  const [wait, setWait] = useState(RESEND_WAIT);

  useEffect(() => () => usePendingSignUp.getState().clear(), []);
  useEffect(() => {
    if (wait <= 0) return undefined;
    const t = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  if (!email) {
    // Reached without a sign-up in progress (a restored route): nothing to confirm.
    return (
      <View style={styles.root}>
        <Header back />
        <View style={styles.body}>
          <Text variant="heading">Start again</Text>
          <Text variant="body" color={colors.muted}>Sign in, and we will send a new code if your email still needs confirming.</Text>
          <Button label="Sign In" onPress={() => router.replace('/sign-in')} />
        </View>
      </View>
    );
  }

  async function submit(typed?: string) {
    const digits = (typed ?? code).replace(/\D/g, '');
    if (digits.length !== 6) return setError('Enter the 6-digit code from the email.');
    setBusy(true);
    setError(null);
    try {
      await verifyEmail(email as string, digits);
      const { password } = usePendingSignUp.getState();
      if (password) {
        const session = await login(email as string, password, Device.deviceName);
        await useSession.getState().signIn(session);
      } else {
        router.replace('/sign-in');
      }
    } catch (err) {
      setError(messageFor(err));
    } finally {
      setBusy(false);
    }
    return undefined;
  }

  async function resend() {
    setNote(null);
    setWait(RESEND_WAIT);
    try {
      await resendVerification(email as string);
      setNote('A new code is on its way.');
    } catch (err) {
      setError(messageFor(err));
    }
  }

  return (
    <KeyboardAvoidingView style={styles.root} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Header back />
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        <View style={styles.icon}><Icon name="mail" size={28} color={colors.accent} /></View>
        <View style={{ gap: space.xs }}>
          <Text variant="display" accessibilityRole="header">Check your email</Text>
          <Text variant="body" color={colors.muted}>
            We sent a 6-digit code to <Text variant="body" weight="semibold" color={colors.text}>{email}</Text>.
          </Text>
        </View>
        {/* Six boxes, filled as the digits arrive; the sixth confirms by itself (2026-12-02). */}
        <CodeBoxes
          value={code}
          invalid={Boolean(error)}
          onChange={(d) => { setCode(d); setError(null); }}
          onDone={(d) => { if (!busy) void submit(d); }}
        />
        {error ? <Text variant="small" weight="semibold" color={colors.danger} accessibilityLiveRegion="assertive">{error}</Text> : null}
        {note ? <Text variant="small" color={colors.success} accessibilityLiveRegion="polite">{note}</Text> : null}
        <Button label="Confirm" onPress={() => { void submit(); }} busy={busy} disabled={code.length < 6} />
        <View style={styles.resend}>
          <Text variant="small" color={colors.muted}>Didn’t get it? Check spam, or</Text>
          <Pressable accessibilityRole="button" accessibilityState={{ disabled: wait > 0 }} disabled={wait > 0} onPress={() => { void resend(); }} style={styles.resendBtn} hitSlop={6}>
            <Text variant="small" weight="bold" color={wait > 0 ? colors.subtle : colors.accent}>
              {wait > 0 ? `send a new code in 0:${String(wait).padStart(2, '0')}` : 'send a new code'}
            </Text>
          </Pressable>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

/**
 * The code as six boxes. One real text field lies over them (clear text, no
 * caret) so the keyboard, paste and the phone's "From Mail" code suggestion
 * all work as usual; the boxes only draw what it holds.
 */
function CodeBoxes({ value, onChange, onDone, invalid }: { value: string; onChange: (d: string) => void; onDone: (d: string) => void; invalid: boolean }) {
  const digits = value.replace(/\D/g, '').slice(0, 6);
  return (
    <View style={styles.boxes}>
      {Array.from({ length: 6 }, (_, i) => (
        <View key={i} style={[styles.box, digits[i] ? styles.boxFilled : null, i === digits.length && styles.boxNext, invalid && styles.boxBad]}>
          <Text style={styles.digit}>{digits[i] ?? ''}</Text>
        </View>
      ))}
      <TextInput
        value={digits}
        onChangeText={(v) => { const d = v.replace(/\D/g, '').slice(0, 6); onChange(d); if (d.length === 6) onDone(d); }}
        keyboardType="number-pad"
        autoComplete="one-time-code"
        textContentType="oneTimeCode"
        maxLength={6}
        autoFocus
        caretHidden
        accessibilityLabel="6-digit code from the email"
        style={styles.codeInput}
      />
    </View>
  );
}

const RESEND_WAIT = 30;

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  body: { padding: space.xl, gap: space.lg },
  icon: { width: 60, height: 60, borderRadius: 18, backgroundColor: colors.coral50, alignItems: 'center', justifyContent: 'center' },
  boxes: { flexDirection: 'row', gap: space.sm },
  box: { flex: 1, height: 58, borderRadius: 14, borderWidth: 1.5, borderColor: colors.border, backgroundColor: colors.bgSunken, alignItems: 'center', justifyContent: 'center' },
  boxFilled: { backgroundColor: colors.white, borderColor: colors.borderStrong },
  boxNext: { borderColor: colors.accent, backgroundColor: colors.white },
  boxBad: { borderColor: colors.danger },
  digit: { fontFamily: fonts.bold, fontSize: 24, lineHeight: 30, color: colors.text },
  codeInput: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, color: 'transparent', backgroundColor: 'transparent', fontSize: 16 },
  resend: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', columnGap: 4 },
  resendBtn: { minHeight: 44, justifyContent: 'center' },
});
