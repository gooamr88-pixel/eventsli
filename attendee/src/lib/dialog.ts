import { create } from 'zustand';

import type { IconName } from '../ui/Icon';

/**
 * What the app's dialog should show (ui/Dialog.tsx draws it). Kept apart from
 * the drawing so code with no screen — the session's "You were signed out" —
 * can ask for a dialog without loading the UI (and its animation library).
 */
export type DialogAction = {
  label: string;
  /** 'cancel' closes softly; 'destructive' is the coral button; 'default' the dark one. */
  style?: 'default' | 'cancel' | 'destructive';
  onPress?: () => void;
};

export type DialogOptions = {
  title: string;
  body?: string;
  icon?: IconName;
  /** Tone of the icon's circle. */
  tone?: 'accent' | 'neutral';
  /** No actions: a single "OK". */
  actions?: DialogAction[];
};

export const useDialog = create<{ current: DialogOptions | null }>(() => ({ current: null }));

export function showDialog(options: DialogOptions) {
  useDialog.setState({ current: options });
}

export function closeDialog() {
  useDialog.setState({ current: null });
}
