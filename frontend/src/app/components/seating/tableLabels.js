import { normaliseShape, tableBody, tableLabelSize, tableScale, toWorld } from './seatingGeometry';

/**
 * TABLE NUMBERS FROM FAR (owner, 2026-12-03: "Tables numbers not appear from
 * far").
 *
 * A table's name is drawn in world units, so on a phone showing the whole
 * room it shrank to a speck. Here every table's name gets a plan for the
 * current zoom:
 *   - big enough on screen already: drawn as it always was (no entry);
 *   - smaller than LABEL_MIN_PX: HELD at that size, on a white pill, so it
 *     reads over chairs and colours (`{ held: true, font }`, font in the
 *     table's own units);
 *   - a held name that would overlap one already placed, or a table drawn
 *     smaller than LABEL_MIN_TABLE_PX: left off (`{ hidden: true }`), so
 *     names never pile into a blur.
 * Tables are taken in the order given (label order), so T1 beats T2.
 *
 * The attendee app's SeatMapView does the same, with the same numbers.
 */
export const LABEL_MIN_PX = 11;
export const LABEL_MIN_TABLE_PX = 12;

/** Pixels per unit in steps of about 9%, so a held name is not redrawn on every step of a zoom. */
export function quantise(k) {
  if (!(k > 0)) return k;
  return 2 ** (Math.round(Math.log2(k) * 8) / 8);
}

/** A name's pill width, in the font's own units (bold, about 0.62 em a character). */
export function pillWidth(label, font) {
  return String(label ?? '').length * 0.62 * font + font * 0.9;
}

const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/**
 * @returns {Map<string, {held?: true, font?: number, hidden?: true}>} only
 *   the tables whose name is drawn differently from its own size. Empty until
 *   the map has been measured (`pxPerUnit` null): nothing changes then.
 */
export function tableLabelPlan(tables, world, pxPerUnit) {
  const plan = new Map();
  if (!pxPerUnit) return plan;
  const placed = [];
  for (const table of tables || []) {
    const shape = normaliseShape(table.shape);
    const body = tableBody(shape, table.seatCount, table.style);
    if (body.kind === 'none') continue;
    const k = quantise(pxPerUnit * tableScale(table.style));
    if (Math.min(body.width, body.height) * k < LABEL_MIN_TABLE_PX) {
      plan.set(table.id, { hidden: true });
      continue;
    }
    if (tableLabelSize(shape, body, table.style) * k >= LABEL_MIN_PX) continue;
    const font = LABEL_MIN_PX / k;
    const pos = toWorld(table.position, world);
    const w = pillWidth(table.label, font) * k;
    const h = font * 1.5 * k;
    const box = { x: pos.x * pxPerUnit - w / 2, y: pos.y * pxPerUnit - h / 2, w, h };
    if (placed.some((b) => overlaps(b, box))) {
      plan.set(table.id, { hidden: true });
      continue;
    }
    placed.push(box);
    plan.set(table.id, { held: true, font });
  }
  return plan;
}
