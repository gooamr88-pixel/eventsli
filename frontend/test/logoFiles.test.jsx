import { describe, test, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { render, screen, within } from '@testing-library/react';
import { BADGES, LOGOS, KIT_ZIP } from '../src/app/components/brand/logoFiles';
import OrganizerBrandPage from '../src/app/organizer/brand/page';
import LogoKit from '../src/app/organizer/events/[id]/LogoKit';

/**
 * Organizer › Logos & badges (2026-12-05, owner: the www.eventsli.com badges,
 * downloadable before an event exists). A download link to a file that is not
 * in /public is a 404 nobody notices until an organizer is on deadline.
 */

const PUBLIC = path.join(__dirname, '..', 'public');
const exists = (href) => fs.existsSync(path.join(PUBLIC, href));

describe('logo files', () => {
  test('every file offered is in public/brand', () => {
    for (const f of [...BADGES, ...LOGOS]) {
      for (const href of [f.preview, f.png, f.svg]) expect(exists(href), href).toBe(true);
    }
    expect(exists(KIT_ZIP)).toBe(true);
  });

  test('the badges carry the web address', () => {
    for (const b of BADGES) expect(fs.readFileSync(path.join(PUBLIC, b.svg), 'utf8')).toMatch(/www\.eventsli\.com/i);
  });
});

describe('Logos & badges page', () => {
  test('offers both badges and every logo as PNG and SVG, plus the zip', () => {
    render(<OrganizerBrandPage />);
    const badges = screen.getByRole('list', { name: 'Web address badges' });
    expect(within(badges).getAllByRole('listitem')).toHaveLength(2);
    expect(within(badges).getByRole('link', { name: /Download PNG\s?— Light badge/ })).toHaveAttribute('href', '/brand/eventsli-badge-light.png');
    expect(within(badges).getByRole('link', { name: /SVG\s?— Dark badge/ })).toHaveAttribute('href', '/brand/eventsli-badge-dark.svg');
    const logos = screen.getByRole('list', { name: 'Eventsli logo files' });
    expect(within(logos).getAllByRole('listitem')).toHaveLength(LOGOS.length);
    expect(within(logos).getByRole('link', { name: /PNG\s?— White logo with tagline/ })).toHaveAttribute('download');
    expect(screen.getByRole('link', { name: /Download everything/ })).toHaveAttribute('href', KIT_ZIP);
  });

  test('the cover screen offers the badges too and links to the page', () => {
    render(<LogoKit />);
    expect(screen.getByRole('link', { name: /PNG\s?— Light badge/ })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'All logos & badges' })).toHaveAttribute('href', '/organizer/brand');
  });
});
