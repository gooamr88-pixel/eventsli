'use client';

import { useState } from 'react';
import { readSeatTiers, seatLabels, withSeatTiers } from '../../../../../components/seating/seatNumbering';
import { inkOn } from '../../../../../components/seating/mapStyle';
import { SelectField } from '../../../../../components/inspector/fields';

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * A TICKET TYPE PER SEAT (2026-11-28, the owner's theatre plans: in row O only
 * 108–110 are one colour, the rest another). Choose a type, then tap the seats
 * that sell as it; tap again to give a seat back to the row's own type.
 *
 * Every seat is a chip with the number it will carry, in its type's colour,
 * left to right as the row is drawn. A seat a buyer already has keeps what
 * they bought (save_venue_map never changes a booked seat's type), so its chip
 * cannot be painted.
 *
 * Stored as `table.seatTiers`, { "<seat index>": tierId } (seatNumbering.js).
 * ─────────────────────────────────────────────────────────────────────────────
 */
export default function SeatTierPainter({ table, tiers = [], palette, onChange }) {
  const [brush, setBrush] = useState(() => (tiers.find((t) => t.id !== table.tierId)?.id || ''));
  const own = readSeatTiers(table);
  const labels = seatLabels(table);
  const booked = new Set((table.bookedSeats || []).map((s) => s.index));
  const ownCount = Object.keys(own).length;
  const nameOf = new Map(tiers.map((t) => [t.id, t.name]));

  const paint = (index) => {
    if (booked.has(index)) return;
    const current = own[String(index)];
    // Tapping a seat already in the brush's type gives it back to the row.
    const next = current && current === brush ? null : brush || null;
    onChange({ seatTiers: withSeatTiers(table, [index], next) });
  };

  return (
    <div className="es-field">
      <SelectField
        label="Paint seats as" value={brush}
        onChange={setBrush}
        options={[['', `The row’s type${table.tierId && nameOf.get(table.tierId) ? ` (${nameOf.get(table.tierId)})` : ''}`], ...tiers.map((t) => [t.id, t.name])]}
        hint="Then tap seats. Tap again to undo."
      />
      <div className="es-seatpaint" role="group" aria-label="Seats, left to right">
        {labels.map((label, i) => {
          const index = i + 1;
          const tierId = own[String(index)] || table.tierId || null;
          const colour = tierId ? palette?.get(tierId) || null : null;
          const isOwn = !!own[String(index)];
          return (
            <button
              key={index} type="button"
              className={`es-seatpaint__seat${isOwn ? ' es-seatpaint__seat--own' : ''}`}
              style={colour ? { background: colour, color: inkOn(colour) || undefined } : undefined}
              disabled={booked.has(index)}
              aria-pressed={isOwn}
              aria-label={`Seat ${label}: ${tierId ? nameOf.get(tierId) || 'ticket type' : 'no ticket type'}${booked.has(index) ? ', booked' : ''}`}
              title={booked.has(index) ? `Seat ${label} is booked and keeps its type` : `Seat ${label}`}
              onClick={() => paint(index)}
            >
              {label}
            </button>
          );
        })}
      </div>
      {ownCount > 0 && (
        <button type="button" className="es-linkbtn self-start text-xs" onClick={() => onChange({ seatTiers: null })}>
          All seats back to the row’s type ({ownCount} changed)
        </button>
      )}
    </div>
  );
}
