'use client';

import { SEAT_RADIUS, rowEnds, uprightTurn } from './seatingGeometry';
import { inkOn } from './mapStyle';

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * HOW ONE SEAT IS DRAWN, AND THE MARKS AROUND IT (2026-11-28, the owner's
 * theatre plans: square seats with the number in each, the row's letter at
 * both ends). Shared by the buyer's map and the editor, so the two can never
 * draw a seat differently. Every size comes from `SEAT_RADIUS`; nothing here
 * decides where a seat goes (seatingGeometry does).
 *
 *   SeatShape   a round dot, or a square turned with its row.
 *   SeatNumber  the seat's number on it, the right way up.
 *   RowLetters  the row's name beyond its first and last seat.
 *
 * WHEN THE NUMBERS SHOW. A number is legible only when a seat is big enough
 * on screen; below that it is a smudge that makes the map look dirty, and on
 * a theatre of a thousand seats it is a thousand text nodes for nothing. So
 * the callers pass how many screen pixels a seat spans and `showsNumbers`
 * decides — the numbers appear as the map is zoomed in, as on any printed
 * plan read up close.
 * ─────────────────────────────────────────────────────────────────────────────
 */

/** A square seat's side: a little smaller than the dot's diameter, so a row
 *  of squares keeps the same gaps a row of dots has. */
const SQUARE = SEAT_RADIUS * 1.84;

/** The smallest a seat may be on screen, in pixels, with its number on it. */
export const NUMBER_MIN_PX = 13;

/** Whether numbers are drawn at this zoom: `seatPx` is a seat's width on screen. */
export function showsNumbers(seatPx) {
  return Number.isFinite(seatPx) && seatPx >= NUMBER_MIN_PX;
}

/** A seat's shape, centred on (0,0). `angle`: the seat's own turn, in degrees. */
export function SeatShape({ square = false, angle = 0, r = SEAT_RADIUS, ...paint }) {
  if (!square) return <circle r={r} {...paint} />;
  const side = SQUARE * (r / SEAT_RADIUS);
  return (
    <rect
      x={-side / 2} y={-side / 2} width={side} height={side} rx={side * 0.16}
      transform={angle ? `rotate(${angle})` : undefined}
      {...paint}
    />
  );
}

/**
 * The ink for a number written on a seat of this fill: black or white for a
 * colour the organizer chose, or the theme's own for the seat states (their
 * fills are CSS variables, so the colour is not known here).
 */
export function seatInk(fill, state = 'available') {
  const ink = inkOn(fill);
  if (ink) return ink;
  if (state === 'selected') return 'var(--es-seat-ink-selected)';
  if (state === 'sold') return 'var(--es-seat-ink-sold)';
  return 'var(--es-seat-ink)';
}

/**
 * The number on a seat. `turn` is the table's own rotation, so the number
 * leans with its row, as on a printed plan, but never reads upside down.
 */
export function SeatNumber({ text, angle = 0, turn = 0, fill, r = SEAT_RADIUS, opacity }) {
  const label = String(text ?? '');
  if (!label) return null;
  const k = r / SEAT_RADIUS;
  const size = (label.length >= 4 ? 5.2 : label.length === 3 ? 6.4 : 8.4) * k;
  const local = uprightTurn(turn + angle) - turn;
  return (
    <text
      transform={local ? `rotate(${local})` : undefined}
      y={size * 0.35} textAnchor="middle" fill={fill} opacity={opacity}
      style={{ fontSize: size, fontWeight: 700, pointerEvents: 'none' }}
      aria-hidden="true"
    >
      {label}
    </text>
  );
}

/**
 * The row's letter just beyond its first and last seat. `turn` is the row's
 * own rotation (see SeatNumber).
 */
export function RowLetters({ letter, seatCount, style, turn = 0, fill, font = {} }) {
  const label = String(letter ?? '').trim();
  if (!label) return null;
  return (
    <g aria-hidden="true" style={{ pointerEvents: 'none' }}>
      {rowEnds(seatCount, style).map((p, i) => {
        const local = uprightTurn(turn + p.angle) - turn;
        return (
          <text
            key={i === 0 ? 'start' : 'end'}
            transform={`translate(${p.x} ${p.y})${local ? ` rotate(${local})` : ''}`}
            y={4} textAnchor="middle"
            className={fill ? undefined : 'fill-ink'} fill={fill || undefined}
            style={{ fontSize: label.length > 2 ? 9 : 11, fontWeight: font.fontWeight || 700, fontFamily: font.fontFamily }}
          >
            {label}
          </text>
        );
      })}
    </g>
  );
}

/**
 * A row's letter: the row it is in its section ("H"), or — for a row not built
 * as part of a section — the last word of its name ("Row H" → "H", "A" → "A").
 */
export function rowLetterOf(table) {
  const own = String(table?.row ?? '').trim();
  if (own) return own.slice(0, 4);
  const words = String(table?.label ?? '').trim().split(/\s+/);
  const last = words[words.length - 1] || '';
  return last.slice(0, 4);
}
