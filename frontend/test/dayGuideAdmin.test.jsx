import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

/**
 * Admin › event › Event day guide (2026-12-04 final review). An organizer's
 * guide goes live without review, so an admin can take it down at once —
 * the whole guide with a reason, or one tip — and show it again later.
 */
vi.mock('../src/app/utils/apiClient', () => ({ post: vi.fn(), del: vi.fn() }));
vi.mock('../src/app/hooks/useApi', () => ({ useApi: vi.fn() }));
vi.mock('../src/app/components/ui/Toast', () => ({ useToast: () => ({ success: vi.fn(), error: vi.fn() }) }));
vi.mock('../src/app/components/ui/Confirm', () => ({ useConfirm: () => async () => ({ reason: 'Misleading parking' }) }));

import { post, del } from '../src/app/utils/apiClient';
import { useApi } from '../src/app/hooks/useApi';
import DayGuidePanel from '../src/app/admin/events/[id]/DayGuidePanel';

const GUIDE = {
  doorsOpenAt: '2026-12-10T17:00:00Z', lastEntryAt: null, arriveEarlyMinutes: null,
  entrance: { en: 'Gate 3', ar: null }, dressCode: { en: 'Smart casual', ar: null },
  facts: { prayerArea: true }, tips: [{ text: 'Come early.', textAr: null }, { text: 'Free parking behind the hall.', textAr: null }],
  updatedAt: '2026-12-04T09:00:00Z', empty: false, timesOutdated: false, hidden: null,
};
const reload = vi.fn();
const withGuide = (guide) => useApi.mockReturnValue({ data: { guide }, loading: false, error: null, reload });

describe('admin event day guide panel', () => {
  beforeEach(() => { post.mockReset(); del.mockReset(); useApi.mockReset(); reload.mockReset(); });

  test('shows what holders read, and Hide sends the reason', async () => {
    const user = userEvent.setup();
    withGuide(GUIDE);
    post.mockResolvedValue({});
    render(<DayGuidePanel eventId="e1" />);
    expect(screen.getByText('Gate 3')).toBeInTheDocument();
    expect(screen.getByText(/Free parking behind the hall/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Hide guide' }));
    expect(post).toHaveBeenCalledWith('/admin/events/e1/day-guide/hide', { reason: 'Misleading parking' });
    expect(reload).toHaveBeenCalled();
  });

  test('Remove takes out one tip, naming the text the admin saw', async () => {
    const user = userEvent.setup();
    withGuide(GUIDE);
    del.mockResolvedValue({});
    render(<DayGuidePanel eventId="e1" />);
    await user.click(screen.getAllByRole('button', { name: 'Remove' })[1]);
    expect(del).toHaveBeenCalledWith('/admin/events/e1/day-guide/tips/1', { body: JSON.stringify({ expected: 'Free parking behind the hall.' }) });
  });

  test('a hidden guide says why, notes later edits, and offers Show again', async () => {
    const user = userEvent.setup();
    withGuide({ ...GUIDE, updatedAt: '2026-12-05T09:00:00Z', hidden: { at: '2026-12-04T10:00:00Z', reason: 'Misleading parking' } });
    post.mockResolvedValue({});
    render(<DayGuidePanel eventId="e1" />);
    expect(screen.getByText('Hidden by Eventsli')).toBeInTheDocument();
    expect(screen.getByText(/edited it since/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Hide guide' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Show again' }));
    expect(post).toHaveBeenCalledWith('/admin/events/e1/day-guide/show');
  });

  test('no guide written: says so, no buttons', () => {
    withGuide({ ...GUIDE, empty: true, tips: [] });
    render(<DayGuidePanel eventId="e1" />);
    expect(screen.getByText(/hasn’t written one/)).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });
});
