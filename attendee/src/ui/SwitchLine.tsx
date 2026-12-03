import { Pressable, StyleSheet, View } from 'react-native';

import { Text } from './Text';
import { colors } from './theme';

/**
 * "New to Eventsli?  Create an account" — the question and its answer on ONE
 * line, the answer in coral (sign-in and sign-up, 2026-12-02). They were a
 * grey line and a big ghost button stacked far apart.
 */
export function SwitchLine({ question, action, onPress }: { question: string; action: string; onPress: () => void }) {
  return (
    <View style={styles.row}>
      <Text variant="small" color={colors.muted}>{question}</Text>
      <Pressable accessibilityRole="button" onPress={onPress} style={styles.button} hitSlop={6}>
        <Text variant="small" weight="bold" color={colors.accent}>{action}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', columnGap: 6 },
  button: { minHeight: 44, justifyContent: 'center' },
});
