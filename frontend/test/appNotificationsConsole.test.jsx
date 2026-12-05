import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('../src/app/utils/apiClient', () => ({ get: vi.fn(), post: vi.fn() }));
const reload = vi.fn();
let history = { items: [], limit: { used: 1, perDay: 3, canSendNow: true, upcoming: 0 } };
vi.mock('../src/app/hooks/useApi', () => ({
  useApi: (path) => ({ data: path ? history : null, error: null, loading: false, reload }),
}));
vi.mock('../src/app/components/ui/Toast', () => ({ useToast: () => ({ success: vi.fn(), error: vi.fn() }) }));
vi.mock('../src/app/components/ui/Confirm', () => ({ useConfirm: () => async () => true }));

import { get, post } from '../src/app/utils/apiClient';
import AppNotificationsConsole from '../src/app/components/appNotifications/AppNotificationsConsole';

/**
 * App notifications, simpler (2026-12-05, owner: "this page is very
 * complex"): two steps — who gets it (one dropdown) and the message — with
 * what a tap opens and when it goes out folded under "More options".
 */

beforeEach(() => {
  vi.clearAllMocks();
  get.mockResolvedValue({ items: [] });
  post.mockResolvedValue({ people: 40, eligible: 12, withApp: 10 });
  history = { items: [], limit: { used: 1, perDay: 3, canSendNow: true, upcoming: 0 } };
});

const AUD = { past_attendees: 'People who came before', event_holders: /^Ticket holders/ };

describe('App notifications page', () => {
  test('three steps; delivery folded with what a tap opens and when', () => {
    render(<AppNotificationsConsole scope="organizer" />);
    expect(screen.getByRole('heading', { name: 'Audience' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Message' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Delivery' })).toBeInTheDocument();
    expect(screen.getAllByText('Opens the app’s notifications').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Right away').length).toBeGreaterThan(0);
    expect(screen.getByText('2 of 3 left today')).toBeInTheDocument();
    expect(screen.getByText('Left today')).toBeInTheDocument();
  });

  test('a wider audience is news & offers, with no kind choice, and is counted', async () => {
    const user = userEvent.setup();
    render(<AppNotificationsConsole scope="organizer" />);
    await user.click(screen.getByRole('radio', { name: AUD['past_attendees'] }));
    expect(screen.queryByRole('button', { name: /Event update/ })).toBeNull();
    expect(screen.getByText(/Only people who turned on News & offers/)).toBeInTheDocument();
    await waitFor(() => expect(post).toHaveBeenCalledWith('/organizer/app-notifications/preview',
      { kind: 'offer', audience: { type: 'past_attendees' } }, { noRedirect: true }));
    expect(await screen.findByText(/12 of 40 said yes to news & offers/)).toBeInTheDocument();
  });

  test('an event audience offers Event update or Promotion', async () => {
    const user = userEvent.setup();
    render(<AppNotificationsConsole scope="admin" />);
    await user.click(screen.getByRole('radio', { name: AUD['event_holders'] }));
    expect(screen.getByRole('button', { name: /Event update/ })).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByRole('button', { name: /Promotion/ }));
    expect(screen.getByText(/Only people who turned on News & offers/)).toBeInTheDocument();
  });

  test('history rows show the figures and the open rate', () => {
    history = {
      limit: null,
      items: [{ id: 'b1', kind: 'update', status: 'sent', title: 'Doors open', body: 'See you', audience: { type: 'all_app' },
        recipients: 20, pushed: 18, opened: 5, sentAt: new Date().toISOString(), action: { type: 'inbox' } }],
    };
    render(<AppNotificationsConsole scope="admin" />);
    expect(screen.getByText('25% opened')).toBeInTheDocument();
    expect(screen.getByText('Scheduled')).toBeInTheDocument();
    expect(screen.getByText('25%')).toBeInTheDocument();
  });

  test('empty history says so', () => {
    history = { limit: null, items: [] };
    render(<AppNotificationsConsole scope="admin" />);
    expect(screen.getByText('Nothing sent yet')).toBeInTheDocument();
  });
});
