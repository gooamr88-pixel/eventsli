import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

/**
 * Admin › Content rule — the moderation queue (2026-12-04). Reported events
 * appear as one case each with a clear status; taking one down goes through
 * the event's own reject endpoint first, and only then are its reports closed.
 */
vi.mock('../src/app/utils/apiClient', () => ({ post: vi.fn(), del: vi.fn() }));
vi.mock('../src/app/hooks/useApi', () => ({ useApi: vi.fn() }));
vi.mock('../src/app/components/ui/Toast', () => ({ useToast: () => ({ success: vi.fn(), error: vi.fn() }) }));
vi.mock('../src/app/components/ui/Confirm', () => ({ useConfirm: () => async () => ({ reason: 'An open bar party, not allowed.' }) }));

import { post } from '../src/app/utils/apiClient';
import { useApi } from '../src/app/hooks/useApi';
import ContentRule from '../src/app/admin/content-rule/ContentRule';

const openCase = {
  eventId: 'e1',
  event: { id: 'e1', slug: 'open-bar', title: 'Open Bar Night', status: 'published', startsAt: '2027-01-10T20:00:00Z', timezone: 'Africa/Cairo', organizer: { name: 'Nights Co' } },
  status: 'open', openCount: 2, totalCount: 3, reasons: { alcohol: 2 },
  firstReportedAt: '2026-12-01T10:00:00Z', lastReportedAt: '2026-12-03T10:00:00Z',
  lastDecision: { status: 'dismissed', action: null, at: '2026-11-30T10:00:00Z', by: { name: 'Admin One' }, note: 'Looked fine then.' },
  reports: [
    { id: 'r2', reason: 'alcohol', status: 'open', fromAccount: false, createdAt: '2026-12-03T10:00:00Z', details: 'Free drinks all night' },
  ],
};

function mockApi(cases, counts = { open: 1, upheld: 0, dismissed: 0, all: 1 }) {
  useApi.mockImplementation((path) => {
    if (path?.startsWith('/admin/content/queue')) {
      return { data: { data: cases, meta: { counts } }, loading: false, error: null, reload: vi.fn() };
    }
    return { data: [], loading: false, error: null, reload: vi.fn() };
  });
}

describe('content rule moderation queue', () => {
  beforeEach(() => { post.mockReset(); useApi.mockReset(); });

  test('a reported event shows a clear status, its counts and its last decision', () => {
    mockApi([openCase]);
    render(<ContentRule />);
    const card = screen.getByText('Open Bar Night').closest('li');
    expect(within(card).getByText('Needs review')).toBeInTheDocument();
    expect(within(card).getByText(/Alcohol ×2/)).toBeInTheDocument();
    expect(within(card).getByText(/2 open reports · 1 decided earlier/)).toBeInTheDocument();
    expect(within(card).getByText(/Admin One/)).toBeInTheDocument();
    // The tabs carry their counts.
    expect(screen.getByRole('button', { name: /needs review\s*1/i })).toBeInTheDocument();
  });

  test('Take down rejects the event FIRST, then closes the reports as upheld', async () => {
    const user = userEvent.setup();
    mockApi([openCase]);
    post.mockResolvedValue({});
    render(<ContentRule />);

    await user.click(screen.getByRole('button', { name: /take down/i }));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
    expect(post.mock.calls[0][0]).toBe('/admin/events/e1/reject');
    expect(post.mock.calls[0][1]).toEqual({ reason: 'An open bar party, not allowed.' });
    expect(post.mock.calls[1][0]).toBe('/admin/content/events/e1/decide');
    expect(post.mock.calls[1][1]).toEqual({ decision: 'upheld', action: 'rejected', note: 'An open bar party, not allowed.' });
  });

  test('if the take-down fails, the reports are NOT closed', async () => {
    const user = userEvent.setup();
    mockApi([openCase]);
    post.mockRejectedValueOnce(Object.assign(new Error('Already reviewed.'), { code: 'CONFLICT' }));
    render(<ContentRule />);

    await user.click(screen.getByRole('button', { name: /take down/i }));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(post.mock.calls[0][0]).toBe('/admin/events/e1/reject');
  });

  test('Dismiss touches only the reports, never the event', async () => {
    const user = userEvent.setup();
    mockApi([openCase]);
    post.mockResolvedValue({});
    render(<ContentRule />);

    await user.click(screen.getByRole('button', { name: /^dismiss$/i }));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(post.mock.calls[0][0]).toBe('/admin/content/events/e1/decide');
    expect(post.mock.calls[0][1].decision).toBe('dismissed');
  });

  test('an upheld case says how the event was dealt with', () => {
    mockApi([{ ...openCase, status: 'upheld', openCount: 0, lastDecision: { status: 'upheld', action: 'suspended', at: '2026-12-04T10:00:00Z', by: { name: 'Admin Two' }, note: 'Casino night.' } }],
      { open: 0, upheld: 1, dismissed: 0, all: 1 });
    render(<ContentRule />);
    expect(screen.getByText('Upheld · event suspended')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /take down/i })).not.toBeInTheDocument();
  });
});
