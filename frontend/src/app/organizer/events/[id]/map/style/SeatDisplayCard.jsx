'use client';

import { cleanLook, seatDisplay } from '../../../../../components/seating/mapStyle';
import { Segmented, Toggle } from '../../../../../components/inspector/fields';

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * SEATS & LABELS (2026-11-28, the owner's theatre plans): how every seat on
 * the map is drawn — round or square, its number written on it, and each
 * row's letter at both of its ends. Saved in the map look, so the buyer's map,
 * the editor and the door map all draw it; picking another look keeps it.
 *
 * Numbers appear as the map is zoomed in (SeatGlyph.showsNumbers): too small
 * to read, a number is only a smudge on the seat.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export default function SeatDisplayCard({ look, onChange }) {
  const d = seatDisplay(look);
  // Not a colour change: the look keeps its name (no "Edited" tag).
  const set = (patch) => onChange((current) => cleanLook({ ...(current || {}), ...patch }));
  return (
    <>
      <Segmented
        label="Seat shape" value={d.square ? 'square' : 'round'}
        options={[['round', 'Round'], ['square', 'Square']]}
        onChange={(v) => set({ seatShape: v === 'square' ? 'square' : undefined })}
      />
      <Toggle
        label="Numbers on seats"
        hint="Each seat shows its number once the map is zoomed in."
        checked={d.numbers}
        onChange={(on) => set({ seatNumbers: on || undefined })}
      />
      <Toggle
        label="Row letters"
        hint="The row’s name at both ends of every row of seats."
        checked={d.rowLabels}
        onChange={(on) => set({ rowLabels: on || undefined })}
      />
    </>
  );
}

/** What the folded section says about itself. */
export function seatDisplaySummary(look) {
  const d = seatDisplay(look);
  const parts = [d.square ? 'Square' : 'Round'];
  if (d.numbers) parts.push('numbers');
  if (d.rowLabels) parts.push('row letters');
  return parts.join(' · ');
}
