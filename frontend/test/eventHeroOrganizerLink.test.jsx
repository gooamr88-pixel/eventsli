import { describe, test, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import EventHero from '../src/app/e/[slug]/EventHero';

/**
 * "Presented by <organizer>" opens the organizer's profile page (owner,
 * 2026-11-28). Without a profile it still jumps to the contact card below.
 */
vi.mock('next/link', () => ({ default: ({ href, children, ...rest }) => <a href={href} {...rest}>{children}</a> }));
vi.mock('next/image', () => ({ default: ({ fill, priority, ...rest }) => <img {...rest} /> }));

const base = { slug: 'gala', title: 'Gala', venue: 'Hillm Venues', city: 'Mississauga', organizer: { name: 'GENERAL' } };
const when = { date: 'Saturday, December 12, 2026' };

describe('Presented by', () => {
  test('links to the organizer profile when there is one', () => {
    render(<EventHero event={{ ...base, organizerProfile: { slug: 'general', name: 'GENERAL' } }} when={when} />);
    expect(screen.getByRole('link', { name: 'GENERAL' })).toHaveAttribute('href', '/o/general');
  });
  test('falls back to the organizer card on the page', () => {
    render(<EventHero event={base} when={when} />);
    expect(screen.getByRole('link', { name: 'GENERAL' })).toHaveAttribute('href', '#event-organizer');
  });
});
