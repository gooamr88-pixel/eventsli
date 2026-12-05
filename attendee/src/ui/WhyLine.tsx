import { StyleSheet, View } from 'react-native';

import type { IconName } from './Icon';
import { Icon } from './Icon';
import { Text } from './Text';
import { colors } from './theme';

/**
 * Why a recommended event is shown (2026-12-05): the API's reasons with
 * `sort=recommended` — "3.2 km from you", "You like music", "In Toronto",
 * "Starts soon", "This week". At most two; nothing when there are none.
 */
const ICONS: Record<string, IconName> = {
  nearby: 'pin', in_city: 'pin', interest: 'heart', soon: 'clock', on_now: 'clock', this_week: 'calendar',
};

export function WhyLine({ reasons }: { reasons?: { code: string; text: string }[] | null }) {
  const list = (reasons ?? []).filter((r) => r?.text).slice(0, 2);
  if (!list.length) return null;
  return (
    <View style={styles.row} accessible accessibilityLabel={`Recommended because: ${list.map((r) => r.text).join(', ')}`}>
      {list.map((r) => (
        <View key={r.code} style={styles.reason}>
          <Icon name={ICONS[r.code] ?? 'info'} size={13} color={colors.accent} />
          <Text variant="caption" weight="semibold" color={colors.muted} numberOfLines={1}>{r.text}</Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 10, rowGap: 2, paddingHorizontal: 4 },
  reason: { flexDirection: 'row', alignItems: 'center', gap: 4, maxWidth: '100%' },
});
