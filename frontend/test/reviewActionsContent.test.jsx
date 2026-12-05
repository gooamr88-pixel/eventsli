import { describe, test, expect, vi, beforeEach } from 'vitest';
import { useState } from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('../src/app/utils/apiClient', () => ({ post: vi.fn(), get: vi.fn() }));

import { post } from '../src/app/utils/apiClient';
import ReviewActions from '../src/app/organizer/events/[id]/ReviewActions';

/**
 * The content rule (owner, 2026-12-04): before an event can go live its
 * organizer confirms it is not built around alcohol, gambling, adult content or
 * drugs. The confirmation sits beside the terms in step 1, and an event that
 * already accepted the terms (started before the rule) is asked only that.
 */
const draft = (review) => ({
  id: 'evt-1',
  title: 'Harbourfront Gala',
  status: 'draft',
  currency: 'CAD',
  fees: {
    commissionPct: 1.5, commissionTaxPct: 0, paymentFeeMode: 'auto',
    paymentFeePct: 2.9, paymentFeeFixedCents: 30, feeBearer: 'buyer', eventTaxPct: 0,
  },
  review: { rejectionReason: null, ...review },
});

function Harness({ initial }) {
  const [event, setEvent] = useState(initial);
  return <ReviewActions event={event} onChanged={(next) => next && setEvent(next)} />;
}

const openReview = () => screen.getByRole('button', { name: /review and submit/i });
const contentBox = () => screen.getByRole('checkbox', { name: /not built around alcohol/i });

describe('ReviewActions — the content confirmation', () => {
  beforeEach(() => { post.mockReset(); });

  test('both boxes are needed, and the content answer is sent before the terms', async () => {
    const user = userEvent.setup();
    const calls = [];
    post.mockImplementation(async (path, body) => {
      calls.push([path, body]);
      if (path.endsWith('/content-declaration')) {
        return { declared: true, event: draft({ termsAccepted: false, contentDeclared: true }) };
      }
      if (path.endsWith('/accept-terms')) {
        return { accepted: true, version: 1, event: draft({ termsAccepted: true, contentDeclared: true }) };
      }
      throw new Error(`unexpected ${path}`);
    });

    render(<Harness initial={draft({ termsAccepted: false, contentDeclared: false })} />);
    const accept = screen.getByRole('button', { name: /accept terms/i });

    await user.click(screen.getByRole('checkbox', { name: /organizer agreement/i }));
    expect(accept).toBeDisabled();
    await user.click(contentBox());
    expect(accept).toBeEnabled();
    await user.click(accept);

    await waitFor(() => expect(openReview()).toBeEnabled());
    expect(calls.map(([p]) => p)).toEqual(['/events/evt-1/content-declaration', '/events/evt-1/accept-terms']);
    expect(calls[0][1]).toEqual({ alcohol: false, gambling: false, adult: false, drugs: false });
    expect(screen.getByText(/content confirmed against the/i)).toBeInTheDocument();
  });

  test('terms already accepted: only the content question is left', async () => {
    const user = userEvent.setup();
    post.mockResolvedValue({ declared: true, event: draft({ termsAccepted: true, contentDeclared: true }) });

    render(<Harness initial={draft({ termsAccepted: true, contentDeclared: false })} />);

    expect(screen.queryByRole('checkbox', { name: /organizer agreement/i })).not.toBeInTheDocument();
    expect(openReview()).toBeDisabled();
    const confirm = screen.getByRole('button', { name: /^confirm$/i });
    expect(confirm).toBeDisabled();
    await user.click(contentBox());
    await user.click(confirm);

    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.calls[0][0]).toBe('/events/evt-1/content-declaration');
    await waitFor(() => expect(openReview()).toBeEnabled());
  });

  test('an older API with no content flag is never asked for it', () => {
    render(<Harness initial={draft({ termsAccepted: true })} />);
    expect(screen.queryByRole('checkbox', { name: /not built around alcohol/i })).not.toBeInTheDocument();
    expect(openReview()).toBeEnabled();
  });
});
