/**
 * The Delete account SCREEN (2026-12-04) against a mocked API: nothing can be
 * deleted until the person proves it is them — the password, or an emailed
 * code for a Google-only account — and ticks the box for upcoming tickets.
 * A signed-in phone alone is never enough.
 */
jest.mock('expo-router', () => ({
  router: { replace: jest.fn(), push: jest.fn(), back: jest.fn(), canGoBack: () => true, canDismiss: () => false, dismissAll: jest.fn() },
}));
jest.mock('@/api/endpoints');
jest.mock('expo-web-browser', () => ({ openBrowserAsync: jest.fn(async () => ({ type: 'opened' })) }));
jest.mock('expo-haptics', () => ({
  selectionAsync: jest.fn(async () => undefined), impactAsync: jest.fn(async () => undefined),
  notificationAsync: jest.fn(async () => undefined),
  ImpactFeedbackStyle: {}, NotificationFeedbackType: {},
}));
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null), setItemAsync: jest.fn(async () => undefined),
  deleteItemAsync: jest.fn(async () => undefined), WHEN_UNLOCKED_THIS_DEVICE_ONLY: 0,
}));
jest.mock('expo-file-system/legacy', () => ({
  documentDirectory: 'file:///docs/', readAsStringAsync: jest.fn(), writeAsStringAsync: jest.fn(async () => undefined),
  deleteAsync: jest.fn(async () => undefined),
}));
jest.mock('react-native-reanimated', () => require('./mocks/reanimated'));
jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);

import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import * as WebBrowser from 'expo-web-browser';

import * as endpoints from '../src/api/endpoints';
import type { AccountDeletionCheck } from '../src/api/types';
import DeleteAccount from '../src/app/delete-account';
import { useSession } from '../src/auth/session';
import { closeDialog, useDialog } from '../src/lib/dialog';
import { queryClient } from '../src/lib/queryClient';

const api = endpoints as jest.Mocked<typeof endpoints>;

const CHECK: AccountDeletionCheck = {
  canDelete: true, blocker: null, blockerMessage: null,
  upcomingTickets: 0, upcomingEvents: 0, paidOrders: 1, confirmWord: 'DELETE',
  deletes: ['Your account’s name, phone number and password'],
  keeps: ['Orders, tickets and payment records'],
  verification: { hasPassword: true, codeTo: 'sa••@example.com', tokenMinutes: 10 },
};

const draw = () => render(<QueryClientProvider client={queryClient}><DeleteAccount /></QueryClientProvider>);
const deleteButton = () => screen.getByRole('button', { name: 'Delete my account' });

beforeEach(() => {
  jest.clearAllMocks();
  queryClient.clear();
  closeDialog();
  useSession.setState({
    account: { token: 'SESSION', expiresAt: new Date(Date.now() + 86_400_000).toISOString(), user: { id: 'u1', email: 'sara@example.com', fullName: 'Sara', role: 'attendee', accountTypes: ['attendee'] } },
  });
});

// The last screen's unmount leaves React Query a cache timer; clearing the
// client after every test has unmounted lets the worker exit cleanly.
afterAll(() => { queryClient.clear(); });

it('shows what is deleted and kept, and cannot delete until the password is given', async () => {
  api.accountDeletionCheck.mockResolvedValue(CHECK);
  api.verifyDeletion.mockResolvedValue({ verificationToken: 'PROOF', expiresInMinutes: 10 });
  await draw();
  expect(await screen.findByText('Your account’s name, phone number and password')).toBeTruthy();
  expect(screen.getByText('Orders, tickets and payment records')).toBeTruthy();

  expect(deleteButton()).toBeDisabled();
  await fireEvent.press(deleteButton());
  expect(api.verifyDeletion).not.toHaveBeenCalled();

  await fireEvent.changeText(screen.getByLabelText('Your password'), 'my password');
  expect(deleteButton()).toBeEnabled();
  await fireEvent.press(deleteButton());
  await waitFor(() => expect(api.verifyDeletion).toHaveBeenCalledWith('SESSION', { password: 'my password' }));
  // Proved — and still nothing deleted until the last question is answered.
  await waitFor(() => expect(useDialog.getState().current?.title).toBe('Delete for good?'));
  expect(api.deleteAccount).not.toHaveBeenCalled();
});

it('a wrong password is said on the screen, and the last question never comes', async () => {
  api.accountDeletionCheck.mockResolvedValue(CHECK);
  const { ApiError } = jest.requireActual('../src/api/client');
  api.verifyDeletion.mockRejectedValue(new ApiError(400, 'WRONG_PASSWORD', 'That password is not right.'));
  await draw();
  await fireEvent.changeText(await screen.findByLabelText('Your password'), 'nope');
  await fireEvent.press(deleteButton());
  expect(await screen.findByText('That password is not right.')).toBeTruthy();
  expect(useDialog.getState().current).toBeNull();
  expect(api.deleteAccount).not.toHaveBeenCalled();
});

it('a Google-only account proves it with an emailed code', async () => {
  api.accountDeletionCheck.mockResolvedValue({ ...CHECK, verification: { hasPassword: false, codeTo: 'sa••@example.com', tokenMinutes: 10 } });
  api.sendDeletionCode.mockResolvedValue({ sent: true, to: 'sa••@example.com' });
  api.verifyDeletion.mockResolvedValue({ verificationToken: 'PROOF', expiresInMinutes: 10 });
  await draw();
  expect(await screen.findByText(/We will email a 6-digit code to sa••@example.com/)).toBeTruthy();
  expect(screen.queryByLabelText('Your password')).toBeNull();
  expect(deleteButton()).toBeDisabled();

  await fireEvent.press(screen.getByRole('button', { name: 'Email me a code' }));
  await waitFor(() => expect(api.sendDeletionCode).toHaveBeenCalledWith('SESSION'));
  await fireEvent.changeText(await screen.findByLabelText('Code from the email'), '12345');
  expect(deleteButton()).toBeDisabled();
  await fireEvent.changeText(screen.getByLabelText('Code from the email'), '123456');
  await fireEvent.press(deleteButton());
  await waitFor(() => expect(api.verifyDeletion).toHaveBeenCalledWith('SESSION', { code: '123456' }));
});

it('upcoming tickets need their own tick before anything else', async () => {
  api.accountDeletionCheck.mockResolvedValue({ ...CHECK, upcomingTickets: 2, upcomingEvents: 1 });
  await draw();
  expect(await screen.findByText('You have 2 tickets for 1 upcoming event')).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText('Your password'), 'my password');
  expect(deleteButton()).toBeDisabled();
  await fireEvent.press(screen.getByRole('checkbox'));
  expect(deleteButton()).toBeEnabled();
});

it('an organizer is told why, with a way to support, and no delete button', async () => {
  api.accountDeletionCheck.mockResolvedValue({ ...CHECK, canDelete: false, blocker: 'ORGANIZER_ACCOUNT', blockerMessage: 'This account runs an organizer profile.' });
  await draw();
  expect(await screen.findByText('This account runs an organizer profile.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Delete my account' })).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Contact support' }));
  expect(WebBrowser.openBrowserAsync).toHaveBeenCalledWith('https://eventsli.com/contact');
});
