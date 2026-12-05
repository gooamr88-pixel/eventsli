import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('../src/app/utils/apiClient', () => ({ post: vi.fn() }));

import { post } from '../src/app/utils/apiClient';
import ReportEvent from '../src/app/e/[slug]/ReportEvent';

/**
 * "Report this event" (the content rule, 2026-12-04): anyone can report an
 * event that breaks the guidelines, choosing a reason first.
 */
describe('ReportEvent', () => {
  beforeEach(() => { post.mockReset(); });

  test('a reason is required, then the report is sent and thanked', async () => {
    const user = userEvent.setup();
    post.mockResolvedValue({ received: true, created: true });
    render(<ReportEvent slug="open-bar-night" title="Open Bar Night" />);

    await user.click(screen.getByRole('button', { name: /report this event/i }));
    const send = screen.getByRole('button', { name: /send report/i });
    expect(send).toBeDisabled();

    await user.click(screen.getByRole('radio', { name: /built around alcohol/i }));
    await user.type(screen.getByRole('textbox'), 'Free drinks all night.');
    await user.click(send);

    expect(post).toHaveBeenCalledWith(
      '/public/events/open-bar-night/report',
      { reason: 'alcohol', details: 'Free drinks all night.' },
      { noRedirect: true },
    );
    expect(await screen.findByText(/thanks for telling us/i)).toBeInTheDocument();
  });

  test('a failed send keeps the form and says why', async () => {
    const user = userEvent.setup();
    post.mockRejectedValue(Object.assign(new Error('Too many reports from here.'), { code: 'RATE_LIMITED' }));
    render(<ReportEvent slug="x" title="X" />);

    await user.click(screen.getByRole('button', { name: /report this event/i }));
    await user.click(screen.getByRole('radio', { name: /gambling/i }));
    await user.click(screen.getByRole('button', { name: /send report/i }));

    expect(await screen.findByRole('button', { name: /send report/i })).toBeInTheDocument();
    expect(screen.queryByText(/thanks for telling us/i)).not.toBeInTheDocument();
  });
});
