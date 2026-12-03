import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

/**
 * Admin › Accounts (2026-12-04): a deleted account reads as Deleted — not as
 * Blocked, which is a suspension an admin can lift — has no controls left,
 * and a SUSPENDED account can be deleted by support with a reason.
 */
const post = vi.fn(async () => ({}));
vi.mock('../src/app/utils/apiClient', () => ({ post: (...a) => post(...a), patch: vi.fn() }));
const ROWS = [
  { id: 'd1', email: 'erased-d1@erased.invalid', fullName: null, role: 'attendee', isDeleted: true, isBlocked: false, organizer: null },
  { id: 's1', email: 'sami@example.com', fullName: 'Sami', role: 'attendee', isDeleted: false, isBlocked: true, organizer: null },
  { id: 'a1', email: 'mona@example.com', fullName: 'Mona', role: 'attendee', isDeleted: false, isBlocked: false, organizer: null },
];
vi.mock('../src/app/hooks/useApi', () => ({
  useApi: () => ({ data: { data: ROWS, pagination: { page: 1, limit: 25, total: 3, totalPages: 1 } }, error: null, loading: false, reload: vi.fn() }),
}));
vi.mock('../src/app/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'me', role: 'admin', isAdmin: true } }) }));
vi.mock('../src/app/hooks/useUrlFilters', () => ({ useUrlFilters: () => ({ get: () => '', set: vi.fn(), page: 1 }) }));
vi.mock('../src/app/components/ui/Toast', () => ({ useToast: () => ({ success: vi.fn(), error: vi.fn() }) }));
const confirm = vi.fn();
vi.mock('../src/app/components/ui/Confirm', () => ({ useConfirm: () => confirm }));
vi.mock('../src/app/admin/organizers/useOrganizerBan', () => ({ useOrganizerBan: () => ({ busyId: null, toggleBan: vi.fn() }) }));

const { default: Users } = await import('../src/app/admin/users/Users');

const rowOf = (text) => screen.getAllByText(text)[0].closest('tr, li, [role="row"], .es-dtcard') || document.body;

beforeEach(() => { post.mockClear(); confirm.mockReset(); });

describe('Admin › Accounts', () => {
  test('a deleted account is labelled Deleted, never Blocked, with nothing to change', () => {
    render(<Users />);
    const row = rowOf('erased-d1@erased.invalid');
    expect(within(row).getByText('Deleted')).toBeInTheDocument();
    expect(within(row).getByText('Deleted account')).toBeInTheDocument();
    expect(within(row).queryByText('Blocked')).not.toBeInTheDocument();
    expect(within(row).queryByRole('button', { name: /Unblock|Block|Delete account/ })).not.toBeInTheDocument();
    expect(within(row).queryByRole('combobox')).not.toBeInTheDocument();
  });

  test('the Status filter offers Deleted on its own', () => {
    render(<Users />);
    const status = screen.getByRole('group', { name: 'Status' });
    expect(within(status).getByRole('button', { name: 'Deleted' })).toBeInTheDocument();
    expect(within(status).getByRole('button', { name: 'Blocked' })).toBeInTheDocument();
  });

  test('support deletes a suspended account, with a reason and DELETE sent', async () => {
    confirm.mockResolvedValue({ reason: 'Emailed from the account address, 4 Dec' });
    const user = userEvent.setup();
    render(<Users />);
    const suspended = rowOf('sami@example.com');
    await user.click(within(suspended).getByRole('button', { name: 'Delete account' }));
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ tone: 'danger', reason: expect.objectContaining({ minLength: 10 }) }));
    expect(post).toHaveBeenCalledWith('/admin/users/s1/delete-account',
      { reason: 'Emailed from the account address, 4 Dec', confirm: 'DELETE' }, { noRedirect: true });
  });

  test('an active account is not offered support deletion (it can delete itself)', () => {
    render(<Users />);
    const active = rowOf('mona@example.com');
    expect(within(active).queryByRole('button', { name: 'Delete account' })).not.toBeInTheDocument();
  });
});
