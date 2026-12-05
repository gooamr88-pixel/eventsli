import * as WebBrowser from 'expo-web-browser';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';

import { countryName } from '@/lib/format';
import { Field } from '@/ui/Field';
import { Icon } from '@/ui/Icon';
import { Flag } from '@/ui/Flag';
import { FIELD, fieldBox, inputColors, inputText } from '@/ui/inputLook';
import { Sheet } from '@/ui/Sheet';
import { Text } from '@/ui/Text';
import { colors, radius, space } from '@/ui/theme';

export type HostForm = { displayName: string; legalName: string; description: string; country: string; agreed: boolean };

/**
 * WHO IS HOSTING — the website's organizer setup (POST /organizer), asked in
 * the app the first time someone posts an event (2026-12-05). The host name
 * is what people see on the event; the full name stays with us.
 */
export function HostProfileStep({ form, onChange, countries, askCountry, errors, termsUrl }: {
  form: HostForm;
  onChange: (patch: Partial<HostForm>) => void;
  /** Countries a host may be in. Empty when the profile already exists (finishing it). */
  countries: string[];
  askCountry: boolean;
  errors: Partial<Record<keyof HostForm, string>>;
  termsUrl: string;
}) {
  const [picking, setPicking] = useState(false);
  return (
    <View style={{ gap: space.lg }}>
      <View style={{ gap: space.md }}>
        <View style={styles.stepIcon}><Icon name="users" size={22} color={colors.accent} strokeWidth={2.2} /></View>
        <View style={{ gap: space.xs }}>
          <Text variant="heading" accessibilityRole="header">Who’s hosting?</Text>
          <Text variant="body" color={colors.muted}>Asked once. People see the host name on your events.</Text>
        </View>
      </View>
      <Field label="Host name" placeholder="e.g. Riverside Book Club" value={form.displayName}
        onChangeText={(v) => onChange({ displayName: v })} error={errors.displayName} maxLength={120} autoCapitalize="words" />
      <Field label="Your full name" placeholder="First and last name" value={form.legalName}
        onChangeText={(v) => onChange({ legalName: v })} error={errors.legalName} maxLength={160} autoCapitalize="words" autoComplete="name"
        hint="Kept private. Used only if we need to reach you about an event." />
      <Field label="About the host" placeholder="Who you are and what you organise, in a sentence or two."
        value={form.description} onChangeText={(v) => onChange({ description: v })} error={errors.description}
        multiline maxLength={2000} style={styles.multi} textAlignVertical="top" />

      {askCountry ? (
        <View style={{ gap: space.xs }}>
          <Text variant="small" weight="semibold">Country</Text>
          <Pressable accessibilityRole="button" accessibilityLabel={`Country, ${form.country ? countryName(form.country) : 'not chosen'}`}
            onPress={() => setPicking(true)} style={[styles.select, errors.country ? { borderColor: colors.danger } : null]}>
            {form.country ? <Flag code={form.country} width={26} /> : <Icon name="globe" size={20} color={colors.muted} />}
            <Text variant="body" weight={form.country ? 'semibold' : undefined} style={{ flex: 1 }} color={form.country ? colors.text : FIELD.placeholder}>
              {form.country ? countryName(form.country) : 'Where you are based'}
            </Text>
            <Icon name="chevronDown" size={18} color={colors.muted} />
          </Pressable>
          {errors.country ? <Text variant="caption" color={colors.danger}>{errors.country}</Text> : null}
        </View>
      ) : null}

      <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: form.agreed }}
        onPress={() => onChange({ agreed: !form.agreed })} style={styles.agree}>
        <View style={[styles.box, form.agreed && styles.boxOn]}>
          {form.agreed ? <Icon name="tick" size={16} color={colors.onAccent} strokeWidth={2.6} /> : null}
        </View>
        <Text variant="small" style={{ flex: 1 }}>
          I agree to the{' '}
          <Text variant="small" weight="semibold" color={colors.accent} onPress={() => { void WebBrowser.openBrowserAsync(termsUrl); }}>
            organizer agreement
          </Text>
          .
        </Text>
      </Pressable>
      {errors.agreed ? <Text variant="caption" color={colors.danger}>{errors.agreed}</Text> : null}

      <CountrySheet visible={picking} countries={countries} value={form.country}
        onPick={(c) => onChange({ country: c })} onClose={() => setPicking(false)} />
    </View>
  );
}

function CountrySheet({ visible, countries, value, onPick, onClose }: {
  visible: boolean; countries: string[]; value: string; onPick: (code: string) => void; onClose: () => void;
}) {
  const [q, setQ] = useState('');
  const rows = useMemo(() => {
    const named = countries.map((c) => ({ code: c, name: countryName(c) })).sort((a, b) => a.name.localeCompare(b.name));
    const needle = q.trim().toLowerCase();
    return needle ? named.filter((r) => r.name.toLowerCase().includes(needle) || r.code.toLowerCase() === needle) : named;
  }, [countries, q]);
  return (
    <Sheet visible={visible} onClose={onClose} title="Country">
      <View style={styles.search}>
        <Icon name="search" size={18} color={colors.muted} />
        <TextInput {...inputColors} value={q} onChangeText={setQ} placeholder="Search countries" placeholderTextColor={colors.placeholder}
          style={[styles.searchInput, inputText]} accessibilityLabel="Search countries" autoCorrect={false} />
      </View>
      <ScrollView style={{ maxHeight: 360 }} keyboardShouldPersistTaps="handled">
        {rows.map((r) => (
          <Pressable key={r.code} accessibilityRole="button" accessibilityState={{ selected: r.code === value }}
            onPress={() => { onPick(r.code); onClose(); }} style={styles.countryRow}>
            <Flag code={r.code} width={28} />
            <Text variant="body" style={{ flex: 1 }}>{r.name}</Text>
            {r.code === value ? <Icon name="tick" size={18} color={colors.accent} /> : null}
          </Pressable>
        ))}
      </ScrollView>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  multi: { minHeight: 110 },
  select: { ...fieldBox, flexDirection: 'row', alignItems: 'center', gap: space.sm },
  stepIcon: { width: 48, height: 48, borderRadius: 16, backgroundColor: colors.coral50, alignItems: 'center', justifyContent: 'center' },
  agree: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 44 },
  box: { width: 24, height: 24, borderRadius: 6, borderWidth: 2, borderColor: colors.borderStrong, alignItems: 'center', justifyContent: 'center' },
  boxOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  search: {
    flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 48, paddingHorizontal: space.md,
    borderRadius: radius.md, backgroundColor: colors.bgSunken, marginBottom: space.sm,
  },
  searchInput: { flex: 1, fontSize: 16, color: colors.text },
  countryRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 52, paddingHorizontal: space.sm },
});
