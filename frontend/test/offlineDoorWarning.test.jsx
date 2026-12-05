import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

/**
 * A door phone with no signal can let in a ticket cancelled after its last
 * sync (2026-12-04, owner: alert, don't block). The organizer side:
 *
 *   · cancelling or refunding while the event is on warns that offline phones
 *     won't know yet;
 *   · the attendee list and its CSV say "Let in offline after it was
 *     cancelled", not "Let in twice".
 */
const api = vi.hoisted(() => ({ post: vi.fn() }));
const confirm = vi.hoisted(() => vi.fn(async () => null));
const ctx = vi.hoisted(() => ({ value: null }));
vi.mock('../src/app/utils/apiClient', () => api);
vi.mock('../src/app/components/ui/Toast', () => ({ useToast: () => ({ success: vi.fn(), error: vi.fn() }) }));
vi.mock('../src/app/components/ui/Confirm', () => ({ useConfirm: () => confirm }));
vi.mock('../src/app/organizer/events/[id]/EventContext', () => ({ useEventContext: () => ctx.value }));

const { doorIsOpen, OFFLINE_DOOR_WARNING } = await import('../src/app/organizer/events/[id]/doorWindow');
const { default: OrderUndo } = await import('../src/app/organizer/events/[id]/offline/OrderUndo');
const { doorListCsv } = await import('../src/app/organizer/events/[id]/attendees/doorListCsv');

const H = 3_600_000;
const iso = (ms) => new Date(ms).toISOString();

describe('doorIsOpen', () => {
  const now = Date.parse('2026-12-10T18:00:00Z');
  test('from 3 h before the start to the end', () => {
    expect(doorIsOpen({ startsAt: iso(now + 2 * H), endsAt: iso(now + 6 * H) }, now)).toBe(true);
    expect(doorIsOpen({ startsAt: iso(now + 4 * H), endsAt: iso(now + 8 * H) }, now)).toBe(false);
    expect(doorIsOpen({ startsAt: iso(now - 5 * H), endsAt: iso(now - H) }, now)).toBe(false);
  });
  test('no end time: six hours after the start; no start: never', () => {
    expect(doorIsOpen({ startsAt: iso(now - 5 * H) }, now)).toBe(true);
    expect(doorIsOpen({ starts_at: iso(now - 7 * H) }, now)).toBe(false);
    expect(doorIsOpen({}, now)).toBe(false);
    expect(doorIsOpen(null, now)).toBe(false);
  });
});

describe('void / refund while the event is on', () => {
  beforeEach(() => { confirm.mockClear(); });
  const order = { orderId: 'o1', amountCents: 5000, currency: 'USD' };

  test('during the event: the dialog warns about offline door phones', async () => {
    ctx.value = { event: { startsAt: iso(Date.now() - H), endsAt: iso(Date.now() + 3 * H) } };
    render(<OrderUndo eventId="e1" order={order} />);
    fireEvent.click(screen.getByRole('button', { name: 'Void' }));
    await waitFor(() => expect(confirm).toHaveBeenCalled());
    render(confirm.mock.calls[0][0].body);
    expect(screen.getByText(OFFLINE_DOOR_WARNING)).toBeTruthy();
  });

  test('a week before: no warning', async () => {
    ctx.value = { event: { startsAt: iso(Date.now() + 7 * 24 * H), endsAt: null } };
    render(<OrderUndo eventId="e1" order={order} />);
    fireEvent.click(screen.getByRole('button', { name: 'Refund' }));
    await waitFor(() => expect(confirm).toHaveBeenCalled());
    render(confirm.mock.calls[0][0].body);
    expect(screen.queryByText(OFFLINE_DOOR_WARNING)).toBeNull();
  });
});

describe('the door list CSV names the kind of conflict', () => {
  const row = (over) => ({ name: 'Sara', email: 's@example.test', checkedIn: false, status: 'valid', conflict: false, conflictKind: null, ...over });
  test('cancelled, then let in offline', () => {
    expect(doorListCsv([row({ status: 'void', conflict: true, conflictKind: 'refused' })], 'UTC')).toContain('Let in offline after it was cancelled');
  });
  test('let in at two doors, and the plain cases, unchanged', () => {
    const csv = doorListCsv([
      row({ checkedIn: true, conflict: true, conflictKind: 'twice' }),
      row({ status: 'void' }),
      row({}),
    ], 'UTC');
    expect(csv).toContain('In (let in at two doors offline)');
    expect(csv).toContain(',Void,');
    expect(csv).toContain('Not yet');
  });
});
