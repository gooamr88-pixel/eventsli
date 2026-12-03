import { Modal, Pressable, StyleSheet, View } from 'react-native';

import { closeDialog, useDialog, type DialogAction } from '../lib/dialog';

import { Button } from './Button';
import { Icon } from './Icon';
import { haptic } from './motion';
import { Text } from './Text';
import { colors, space } from './theme';

/**
 * The app's own dialog, in place of the phone's system alert (2026-12-02,
 * owner, screenshot of "Log out?": "very bad"). Android draws Alert.alert in
 * the PHONE's theme — that phone's handwriting font, teal capitals, the
 * title pushed to the right — nothing like Eventsli. This one is Inter, our
 * colours, our buttons, on every phone.
 *
 *   showDialog({ title, body, icon, actions })
 *
 * Callable from anywhere, screens or not (the session's "You were signed
 * out" comes from outside React): one DialogHost, mounted once in the root
 * layout, draws whatever was asked last. Android's back button and a tap on
 * the dimmed backdrop choose the cancel action, or close it when there is
 * none to choose.
 */
export { showDialog } from '../lib/dialog';
export type { DialogAction, DialogOptions } from '../lib/dialog';

const close = closeDialog;

export function DialogHost() {
  const d = useDialog((s) => s.current);
  const actions: DialogAction[] = d?.actions?.length ? d.actions : [{ label: 'OK' }];
  // Main action first, Cancel last, as people expect on a phone sheet.
  const ordered = [...actions.filter((a) => a.style !== 'cancel'), ...actions.filter((a) => a.style === 'cancel')];
  const cancel = actions.find((a) => a.style === 'cancel');
  const choose = (a: DialogAction | undefined) => {
    close();
    if (a?.style === 'destructive') haptic.commit();
    a?.onPress?.();
  };

  return (
    <Modal visible={Boolean(d)} transparent animationType="fade" statusBarTranslucent onRequestClose={() => choose(cancel)}>
      <View style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={() => choose(cancel)} accessibilityRole="button" accessibilityLabel={cancel ? cancel.label : 'Close'} />
        {d ? (
          <View style={styles.card} accessibilityViewIsModal accessibilityRole="alert">
            {d.icon ? (
              <View style={[styles.icon, d.tone === 'neutral' && { backgroundColor: colors.bgSunken }]}>
                <Icon name={d.icon} size={24} color={d.tone === 'neutral' ? colors.text : colors.accent} strokeWidth={2} />
              </View>
            ) : null}
            <Text variant="title" align="center" accessibilityRole="header">{d.title}</Text>
            {d.body ? <Text variant="body" color={colors.muted} align="center">{d.body}</Text> : null}
            <View style={styles.actions}>
              {ordered.map((a) => (
                <Button
                  key={a.label}
                  label={a.label}
                  variant={a.style === 'cancel' ? 'soft' : a.style === 'destructive' ? 'primary' : 'dark'}
                  onPress={() => choose(a)}
                />
              ))}
            </View>
          </View>
        ) : null}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: space.xl, backgroundColor: 'rgba(17,16,24,0.55)' },
  card: { width: '100%', maxWidth: 400, alignItems: 'stretch', gap: space.md, padding: space.xl, paddingTop: space.xl, borderRadius: 26, backgroundColor: colors.white },
  icon: { alignSelf: 'center', width: 56, height: 56, borderRadius: 28, backgroundColor: colors.coral50, alignItems: 'center', justifyContent: 'center', marginBottom: space.xs },
  actions: { gap: space.sm, marginTop: space.sm },
});
