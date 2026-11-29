'use client';

import { MAX_SEAT_START } from '../../../../../components/seating/seatNumbering';
import { NumberField, Segmented } from '../../../../../components/inspector/fields';

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * HOW A ROW'S SEATS ARE NUMBERED (2026-11-28, the owner's theatre plans):
 * the first number, every number or only odd/even ones, and which way they
 * run. One control for the table inspector, the multi-select inspector and the
 * section builder, so the three always offer the same thing.
 *
 *   1, 2, 3 … 14        first 1,   every number,  left to right (the default)
 *   1, 3, 5 … 27        first 1,   odd or even,   left to right (a right block)
 *   28, 26 … 2          first 2,   odd or even,   right to left (a left block)
 *   101, 102 … 114      first 101, every number,  left to right (the middle)
 *
 * `value`: { start, step, reverse } (seatNumbering.readNumbering).
 * `onChange(patch)`: the table fields that change — { seatStart, seatStep,
 * seatReverse } — with the defaults written as null, so a table put back to
 * 1, 2, 3 leaves nothing behind.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export default function SeatNumberingFields({ value, onChange, preview = null }) {
  const { start, step, reverse } = value;
  return (
    <>
      <NumberField
        label="First seat number" value={start} min={0} max={MAX_SEAT_START}
        onChange={(n) => onChange({ seatStart: n === 1 ? null : n })}
        hint={step === 2 ? 'Odd to number 1, 3, 5…; even for 2, 4, 6…' : null}
      />
      <Segmented
        label="Numbers" value={step === 2 ? '2' : '1'}
        options={[['1', 'Every number'], ['2', 'Odd or even']]}
        onChange={(v) => onChange({ seatStep: v === '2' ? 2 : null })}
        stacked
      />
      <Segmented
        label="Direction" value={reverse ? 'rtl' : 'ltr'}
        options={[['ltr', 'Left to right'], ['rtl', 'Right to left']]}
        onChange={(v) => onChange({ seatReverse: v === 'rtl' ? true : null })}
        stacked
      />
      {preview && <p className="es-field__hint es-nums">{preview}</p>}
    </>
  );
}

/** A table's fields with this numbering patch applied (null removes the key). */
export function applyNumbering(table, patch) {
  const next = {};
  for (const [k, v] of Object.entries(patch)) next[k] = v === null ? undefined : v;
  return next;
}
