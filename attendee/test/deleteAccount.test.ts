/**
 * Delete my account — the steps that talk to the server (lib/deleteAccount,
 * 2026-12-04): ownership is proved first, the last question is the app's own
 * dialog, and only "Delete my account" in it deletes anything.
 */
jest.mock('../src/api/endpoints', () => ({
  verifyDeletion: jest.fn(),
  deleteAccount: jest.fn(),
}));

import { ApiError, NetworkError } from '../src/api/client';
import { deleteAccount, verifyDeletion } from '../src/api/endpoints';
import type { AccountDeletionCheck } from '../src/api/types';
import { confirmAndDelete, prove, ticketsTitle } from '../src/lib/deleteAccount';
import { closeDialog, useDialog } from '../src/lib/dialog';

const verify = verifyDeletion as jest.MockedFunction<typeof verifyDeletion>;
const remove = deleteAccount as jest.MockedFunction<typeof deleteAccount>;

const CHECK: AccountDeletionCheck = {
  canDelete: true, blocker: null, blockerMessage: null,
  upcomingTickets: 0, upcomingEvents: 0, paidOrders: 2, confirmWord: 'DELETE',
  deletes: ['a'], keeps: ['b'],
};

const dialog = () => useDialog.getState().current;
/** What DialogHost does on a tap: close, then the action's onPress. */
function press(label: string) {
  const a = dialog()?.actions?.find((x) => x.label === label);
  if (!a) throw new Error(`no "${label}" in ${JSON.stringify(dialog()?.actions?.map((x) => x.label))}`);
  closeDialog();
  a.onPress?.();
}
const flush = () => new Promise((r) => setTimeout(r, 0));
const hooks = (over = {}) => ({
  token: 'T', verificationToken: 'V', keepTickets: false,
  onBusy: jest.fn(), onDeleted: jest.fn(async () => undefined), onNewTickets: jest.fn(), onProofExpired: jest.fn(),
  ...over,
});

beforeEach(() => {
  jest.clearAllMocks();
  closeDialog();
});

describe('prove', () => {
  it('a password or code becomes a verification token', async () => {
    verify.mockResolvedValue({ verificationToken: 'V', expiresInMinutes: 10 });
    await expect(prove('T', { password: 'pw' })).resolves.toEqual({ ok: true, verificationToken: 'V' });
    expect(verify).toHaveBeenCalledWith('T', { password: 'pw' });
  });

  it('a wrong code says so, with the tries left', async () => {
    verify.mockRejectedValue(new ApiError(400, 'INVALID_CODE', 'That code is not right.', { remaining: 3 }));
    await expect(prove('T', { code: '123456' })).resolves.toEqual({ ok: false, message: 'That code is not right. 3 tries left.', remaining: 3 });
  });
});

describe('confirmAndDelete', () => {
  it('asks once more; only "Delete my account" deletes, with the proof, then signs out', async () => {
    remove.mockResolvedValue({ deleted: true, signedOut: true, ordersKept: 2, upcomingTickets: 0 });
    const h = hooks();
    confirmAndDelete(h);
    expect(dialog()?.title).toBe('Delete for good?');
    expect(remove).not.toHaveBeenCalled();
    press('Delete my account');
    await flush();
    expect(remove).toHaveBeenCalledWith('T', 'V', false);
    expect(h.onDeleted).toHaveBeenCalledTimes(1);
    expect(dialog()?.title).toBe('Your account is deleted');
    expect(h.onBusy).toHaveBeenLastCalledWith(false);
  });

  it('Cancel deletes nothing', () => {
    confirmAndDelete(hooks());
    press('Cancel');
    expect(remove).not.toHaveBeenCalled();
    expect(dialog()).toBeNull();
  });

  it('the tickets yes is sent, and the end says they stay valid', async () => {
    remove.mockResolvedValue({ deleted: true, signedOut: true, ordersKept: 2, upcomingTickets: 3 });
    confirmAndDelete(hooks({ keepTickets: true }));
    expect(dialog()?.body).toMatch(/tickets stay valid/);
    press('Delete my account');
    await flush();
    expect(remove).toHaveBeenCalledWith('T', 'V', true);
    expect(dialog()?.body).toMatch(/tickets stay valid/);
  });

  it('an expired proof asks for it again, and nothing is deleted', async () => {
    remove.mockRejectedValue(new ApiError(403, 'VERIFICATION_REQUIRED', 'Confirm it is you first.'));
    const h = hooks();
    confirmAndDelete(h);
    press('Delete my account');
    await flush();
    expect(h.onProofExpired).toHaveBeenCalled();
    expect(h.onDeleted).not.toHaveBeenCalled();
    expect(dialog()?.title).toBe('Confirm it’s you again');
  });

  it('tickets bought meanwhile: the numbers go back to the screen', async () => {
    const check = { ...CHECK, upcomingTickets: 1, upcomingEvents: 1 };
    remove.mockRejectedValue(new ApiError(409, 'HAS_UPCOMING_TICKETS', 'You have tickets.', { check }));
    const h = hooks();
    confirmAndDelete(h);
    press('Delete my account');
    await flush();
    expect(h.onNewTickets).toHaveBeenCalledWith(check);
    expect(dialog()?.title).toBe('You have 1 ticket for 1 upcoming event');
    expect(h.onDeleted).not.toHaveBeenCalled();
  });

  it('a refusal says nothing changed; a lost connection does not claim that', async () => {
    remove.mockRejectedValueOnce(new ApiError(409, 'ORGANIZER_ACCOUNT', 'This account runs an organizer profile.'));
    confirmAndDelete(hooks());
    press('Delete my account');
    await flush();
    expect(dialog()?.body).toMatch(/Nothing was changed/);

    remove.mockRejectedValueOnce(new NetworkError());
    confirmAndDelete(hooks());
    press('Delete my account');
    await flush();
    expect(dialog()?.title).toBe('Account not deleted');
    expect(dialog()?.body).not.toMatch(/Nothing was changed/);
  });
});

it('the tickets title counts properly', () => {
  expect(ticketsTitle(3, 2)).toBe('You have 3 tickets for 2 upcoming events');
  expect(ticketsTitle(1, 0)).toBe('You have 1 ticket for 1 upcoming event');
});
