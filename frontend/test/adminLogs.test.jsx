import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within, fireEvent, waitFor } from '@testing-library/react';

/**
 * Admin › Logs (owner, 2026-11-29: "download / delete / archive all logs in
 * all platform professionally").
 */
const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), del: vi.fn(), patch: vi.fn() }));
let answers = {};
let role = 'super_admin';
vi.mock('../src/app/utils/apiClient', () => api);
vi.mock('../src/app/hooks/useApi', () => ({
  useApi: (path) => {
    const key = Object.keys(answers).find((k) => path && path.startsWith(k));
    return { data: key ? answers[key] : null, error: null, loading: false, reload: vi.fn() };
  },
}));
vi.mock('../src/app/hooks/useAuth', () => ({ useAuth: () => ({ user: { isSuperAdmin: role === 'super_admin' } }) }));
vi.mock('../src/app/hooks/useModal', () => ({ useModal: () => {} }));
const toast = { success: vi.fn(), error: vi.fn() };
vi.mock('../src/app/components/ui/Toast', () => ({ useToast: () => toast }));

const { default: Logs } = await import('../src/app/admin/logs/Logs');

const log = (over) => ({
  group: 'Admin & security', description: 'What happened.', entries: 1200, oldest: '2025-01-01T00:00:00Z', newest: '2026-11-29T00:00:00Z',
  bytes: 2_500_000, minDays: 0, protected: false, autoArchiveDays: null, archived: { files: 0, entries: 0, bytes: 0 }, ...over,
});

beforeEach(() => {
  role = 'super_admin';
  Object.values(api).forEach((f) => f.mockReset());
  answers = {
    '/admin/logs': [
      log({ key: 'admin_audit', label: 'Admin activity' }),
      log({ key: 'payment_audit', label: 'Payments taken offline', group: 'Money', protected: true, minDays: 2555, keepNote: 'A financial record: kept 7 years for tax.' }),
    ],
    '/admin/log-archives': {
      data: [{
        id: 'a1', log: 'admin_audit', label: 'Admin activity', firstAt: '2025-01-01T00:00:00Z', lastAt: '2025-06-01T00:00:00Z',
        entries: 900, bytes: 40_000, sha256: 'ab'.repeat(32), reason: 'Yearly archive run', automatic: true, createdAt: '2026-11-29T00:00:00Z', createdBy: null,
      }],
      pagination: { page: 1, totalPages: 1, total: 1 },
    },
  };
});

describe('Admin › Logs', () => {
  it('lists every log with its size and protection, and the archive files', () => {
    render(<Logs />);
    const table = screen.getAllByRole('table')[0];
    const pay = within(table).getByText('Payments taken offline').closest('tr');
    expect(pay.textContent).toContain('Protected');
    expect(pay.textContent).toContain('never deleted');
    expect(pay.textContent).toContain('7 years');
    const audit = within(table).getByText('Admin activity').closest('tr');
    expect(audit.textContent).toContain('1,200');
    expect(audit.textContent).toContain('2.4 MB');
    const files = screen.getAllByRole('table')[1];
    expect(files.textContent).toContain('900');
    expect(files.textContent).toContain('automatic');
    expect(files.textContent).toMatch(/SHA-256 abababababab/);
  });

  it('offers no Delete for a protected log', () => {
    render(<Logs />);
    fireEvent.click(screen.getByRole('button', { name: 'More for Payments taken offline' }));
    expect(screen.getByText('Archive…')).toBeInTheDocument();
    expect(screen.queryByText('Delete…')).toBeNull();
  });

  it('an admin who is not a super admin can only download', () => {
    role = 'admin';
    render(<Logs />);
    expect(screen.queryByRole('button', { name: 'More for Admin activity' })).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Download' }).length).toBe(2);
  });

  it('archiving shows the count, and waits for a reason and the typed word', async () => {
    api.get.mockResolvedValue({ entries: 900, before: '2025-11-29T00:00:00Z' });
    api.post.mockResolvedValue({ archived: 900, files: 1 });
    render(<Logs />);
    fireEvent.click(screen.getByRole('button', { name: 'More for Admin activity' }));
    fireEvent.click(screen.getByText('Archive…'));
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByText('900');
    expect(api.get).toHaveBeenCalledWith('/admin/logs/admin_audit/preview?days=365', expect.anything());

    const go = within(dialog).getByRole('button', { name: /Archive 900 entries/ });
    expect(go).toBeDisabled();
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Why?' }), { target: { value: 'Yearly archive of activity' } });
    fireEvent.change(within(dialog).getByRole('textbox', { name: /Type ARCHIVE/ }), { target: { value: 'ARCHIVE' } });
    expect(go).toBeEnabled();
    fireEvent.click(go);
    await waitFor(() => expect(api.post).toHaveBeenCalledWith(
      '/admin/logs/admin_audit/archive',
      { days: 365, reason: 'Yearly archive of activity', confirm: 'ARCHIVE' },
      expect.anything(),
    ));
    expect(toast.success).toHaveBeenCalled();
  });

  it('a protected log offers only ages past its retention', async () => {
    api.get.mockResolvedValue({ entries: 0 });
    render(<Logs />);
    fireEvent.click(screen.getByRole('button', { name: 'More for Payments taken offline' }));
    fireEvent.click(screen.getByText('Archive…'));
    const dialog = await screen.findByRole('dialog');
    const options = within(dialog).getAllByRole('option').map((o) => o.textContent);
    expect(options).toEqual(['Older than 7 years']);
  });
});
