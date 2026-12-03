import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

/**
 * Account › Sign-in & security › Delete your account (2026-12-04, Apple
 * 5.1.1(v)). A signed-in browser alone is never enough: the password — or an
 * emailed code, the only way for a Google-only account — then DELETE typed.
 * Tickets for upcoming events need their own yes; the server's lists are shown.
 */
const get = vi.fn();
const post = vi.fn();
const del = vi.fn();
vi.mock('../src/app/utils/apiClient', () => ({
  get: (...a) => get(...a),
  post: (...a) => post(...a),
  del: (...a) => del(...a),
}));
const setAuthUser = vi.fn();
vi.mock('../src/app/hooks/useAuth', () => ({ setAuthUser: (...a) => setAuthUser(...a) }));

import DeleteAccount from '../src/app/account/security/DeleteAccount';

const CHECK = {
  canDelete: true, blocker: null, blockerMessage: null,
  upcomingTickets: 0, upcomingEvents: 0, paidOrders: 1, confirmWord: 'DELETE',
  deletes: ['Your account’s name, phone number and password'],
  keeps: ['Orders, tickets and payment records'],
  verification: { hasPassword: true, codeTo: 'mo••@example.com', tokenMinutes: 10 },
};

beforeEach(() => {
  get.mockReset();
  post.mockReset();
  del.mockReset();
  setAuthUser.mockReset();
});

async function openWith(check) {
  get.mockResolvedValue(check);
  const user = userEvent.setup();
  render(<DeleteAccount />);
  await user.click(screen.getByRole('button', { name: 'Delete account' }));
  return user;
}

const go = () => screen.getByRole('button', { name: 'Delete my account' });

describe('Delete your account', () => {
  test('shows what goes and stays; needs the password AND the typed word; proves first, then deletes', async () => {
    post.mockResolvedValue({ verificationToken: 'PROOF', expiresInMinutes: 10 });
    del.mockResolvedValue({ deleted: true, signedOut: true, ordersKept: 1, upcomingTickets: 0 });
    const user = await openWith(CHECK);

    expect(screen.getByRole('heading', { name: 'Delete your account?' })).toBeInTheDocument();
    expect(screen.getByText('Your account’s name, phone number and password')).toBeInTheDocument();
    expect(screen.getByText('Orders, tickets and payment records')).toBeInTheDocument();

    // The typed word alone is not enough — a signed-in session is not proof.
    await user.type(screen.getByLabelText('Type DELETE to confirm'), 'delete');
    expect(go()).toBeDisabled();
    await user.type(screen.getByLabelText('Your password'), 'my password');
    expect(go()).toBeEnabled();

    await user.click(go());
    expect(post).toHaveBeenCalledWith('/me/account-deletion/verify', { password: 'my password' }, { noRedirect: true });
    expect(del).toHaveBeenCalledWith('/me', expect.objectContaining({ noRedirect: true }));
    expect(JSON.parse(del.mock.calls[0][1].body)).toEqual({ confirm: 'delete', keepTickets: false, verificationToken: 'PROOF' });
    expect(await screen.findByRole('heading', { name: 'Your account is deleted' })).toBeInTheDocument();
  });

  test('a wrong password stops before anything is deleted', async () => {
    post.mockRejectedValue(Object.assign(new Error('That password is not right.'), { code: 'WRONG_PASSWORD', status: 400 }));
    const user = await openWith(CHECK);
    await user.type(screen.getByLabelText('Your password'), 'nope');
    await user.type(screen.getByLabelText('Type DELETE to confirm'), 'DELETE');
    await user.click(go());
    expect((await screen.findAllByText(/That password is not right/)).length).toBeGreaterThan(0);
    expect(del).not.toHaveBeenCalled();
  });

  test('a Google-only account proves it with an emailed code', async () => {
    post.mockImplementation(async (path) => (path.endsWith('/code')
      ? { sent: true, to: 'mo••@example.com' }
      : { verificationToken: 'PROOF', expiresInMinutes: 10 }));
    del.mockResolvedValue({ deleted: true, signedOut: true, ordersKept: 0, upcomingTickets: 0 });
    const user = await openWith({ ...CHECK, verification: { hasPassword: false, codeTo: 'mo••@example.com', tokenMinutes: 10 } });

    expect(screen.queryByLabelText('Your password')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Use my password instead' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Email me a code' }));
    expect(post).toHaveBeenCalledWith('/me/account-deletion/code', undefined, { noRedirect: true });
    expect(await screen.findByText(/We sent a 6-digit code to mo••@example.com/)).toBeInTheDocument();

    await user.type(screen.getByLabelText('Type DELETE to confirm'), 'DELETE');
    await user.type(screen.getByLabelText('Code from the email'), '12345');
    expect(go()).toBeDisabled();
    await user.type(screen.getByLabelText('Code from the email'), '6');
    await user.click(go());
    expect(post).toHaveBeenLastCalledWith('/me/account-deletion/verify', { code: '123456' }, { noRedirect: true });
    expect(JSON.parse(del.mock.calls[0][1].body).verificationToken).toBe('PROOF');
  });

  test('Cancel deletes nothing', async () => {
    const user = await openWith(CHECK);
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('heading', { name: 'Delete your account?' })).not.toBeInTheDocument();
    expect(post).not.toHaveBeenCalled();
    expect(del).not.toHaveBeenCalled();
  });

  test('upcoming tickets need their own yes, which is sent', async () => {
    post.mockResolvedValue({ verificationToken: 'PROOF', expiresInMinutes: 10 });
    del.mockResolvedValue({ deleted: true, signedOut: true, ordersKept: 2, upcomingTickets: 2 });
    const user = await openWith({ ...CHECK, upcomingTickets: 2, upcomingEvents: 1 });
    expect(screen.getByText('You have 2 tickets for 1 upcoming event.')).toBeInTheDocument();

    await user.type(screen.getByLabelText('Your password'), 'my password');
    await user.type(screen.getByLabelText('Type DELETE to confirm'), 'DELETE');
    expect(go()).toBeDisabled();
    await user.click(screen.getByRole('checkbox'));
    expect(go()).toBeEnabled();
    await user.click(go());
    expect(JSON.parse(del.mock.calls[0][1].body)).toMatchObject({ keepTickets: true });
    expect(await screen.findByText(/tickets stay valid/)).toBeInTheDocument();
  });

  test('an expired confirmation asks for proof again', async () => {
    post.mockResolvedValue({ verificationToken: 'PROOF', expiresInMinutes: 10 });
    del.mockRejectedValueOnce(Object.assign(new Error('Confirm it is you first.'), { code: 'VERIFICATION_REQUIRED', status: 403 }));
    const user = await openWith(CHECK);
    await user.type(screen.getByLabelText('Your password'), 'my password');
    await user.type(screen.getByLabelText('Type DELETE to confirm'), 'DELETE');
    await user.click(go());
    expect(await screen.findByLabelText('Your password')).toHaveValue('');
    expect(go()).toBeDisabled();
  });

  test('an organizer is told why, with no delete button', async () => {
    await openWith({ ...CHECK, canDelete: false, blocker: 'ORGANIZER_ACCOUNT', blockerMessage: 'This account runs an organizer profile.' });
    expect(screen.getByText('This account runs an organizer profile.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete my account' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Contact support' })).toHaveAttribute('href', '/contact');
  });

  test('tickets bought meanwhile: the refusal brings the numbers and asks again', async () => {
    post.mockResolvedValue({ verificationToken: 'PROOF', expiresInMinutes: 10 });
    del.mockRejectedValueOnce(Object.assign(new Error('You have tickets for upcoming events.'), {
      code: 'HAS_UPCOMING_TICKETS', status: 409, meta: { check: { ...CHECK, upcomingTickets: 1, upcomingEvents: 1 } },
    }));
    const user = await openWith(CHECK);
    await user.type(screen.getByLabelText('Your password'), 'my password');
    await user.type(screen.getByLabelText('Type DELETE to confirm'), 'DELETE');
    await user.click(go());
    expect(await screen.findByText('You have 1 ticket for 1 upcoming event.')).toBeInTheDocument();
    expect(go()).toBeDisabled();
    expect(within(screen.getByRole('dialog')).getByText(/Confirmed for the next 10 minutes/)).toBeInTheDocument();
  });
});
