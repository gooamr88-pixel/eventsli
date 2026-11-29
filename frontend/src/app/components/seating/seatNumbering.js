/**
 * ─────────────────────────────────────────────────────────────────────────────
 * THEATRE SEAT NUMBERING (2026-11-28, the owner's theatre plans: odd seats on
 * one side, even on the other counting out from the aisle, 101–114 in the
 * middle). Pure, and shared by the editor, the buyer's map, the door map and
 * the attendee app.
 *
 * A seat has two different things that used to be one:
 *
 *   its INDEX   1..n, left to right in its table's own frame: where the map
 *               draws it (seatingGeometry.seatPositions' order). Never shown.
 *   its NUMBER  the label on the ticket: 1, 2, 3 … by default, or 2, 4, 6, or
 *               28, 26 … 2, or 101 … 114 — the table's numbering.
 *
 * `seatLabel` is the database's `seat_label` (migration 20261223090000), line
 * for line; seatNumbering.test.js reads the SQL and holds the two equal.
 * ─────────────────────────────────────────────────────────────────────────────
 */

export const MAX_SEAT_START = 9999;

/** A table's numbering: `{ start, step, reverse }`, defaults for anything odd. */
export function readNumbering(table) {
  const start = Number(table?.seatStart);
  const step = Number(table?.seatStep);
  return {
    start: Number.isInteger(start) && start >= 0 && start <= MAX_SEAT_START ? start : 1,
    step: step === 2 ? 2 : 1,
    reverse: table?.seatReverse === true,
  };
}

/** True when the table numbers its seats the default way: 1, 2, 3 … */
export function isPlainNumbering(table) {
  const n = readNumbering(table);
  return n.start === 1 && n.step === 1 && !n.reverse;
}

/** The number printed on seat `index` (1-based) of a table of `count` seats. */
export function seatLabel(numbering, count, index) {
  const { start, step, reverse } = numbering;
  return String(start + (reverse ? count - index : index - 1) * step);
}

/** Every seat's number, in index order. */
export function seatLabels(table) {
  const n = readNumbering(table);
  const count = Math.max(0, Math.round(Number(table?.seatCount) || 0));
  return Array.from({ length: count }, (_, i) => seatLabel(n, count, i + 1));
}

/** "1 – 14", "28 – 2, even", "101 – 114". */
export function numberingSummary(table) {
  const labels = seatLabels(table);
  if (labels.length === 0) return '';
  const n = readNumbering(table);
  const range = labels.length === 1 ? labels[0] : `${labels[0]} – ${labels[labels.length - 1]}`;
  if (n.step === 2) return `${range}, ${n.start % 2 === 0 ? 'even' : 'odd'}`;
  return range;
}

/**
 * The order a table's seats are drawn in: by index when the server sent one,
 * else by number, as every seat was drawn before indexes existed (and a seat
 * numbered 1..n has index = number).
 */
export function seatOrder(a, b) {
  const ai = Number(a?.index);
  const bi = Number(b?.index);
  if (Number.isInteger(ai) && ai > 0 && Number.isInteger(bi) && bi > 0) return ai - bi;
  return Number(a?.number) - Number(b?.number) || String(a?.number).localeCompare(String(b?.number));
}

/**
 * SEATS WITH A TICKET TYPE OF THEIR OWN (2026-11-28): `table.seatTiers`,
 * { "<index>": tierId }. Cleaned to the seats the table has.
 */
export function readSeatTiers(table) {
  const raw = table?.seatTiers;
  const count = Math.round(Number(table?.seatCount) || 0);
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw)) {
    const i = Number(k);
    if (Number.isInteger(i) && i >= 1 && i <= count && typeof v === 'string' && v) out[String(i)] = v;
  }
  return out;
}

/** The ticket type seat `index` sells as: its own, else its table's. */
export function seatTierOf(table, index) {
  return readSeatTiers(table)[String(index)] || table?.tierId || null;
}

/** `seatTiers` with these seats set to `tierId` (null: back to the table's type). */
export function withSeatTiers(table, indexes, tierId) {
  const next = readSeatTiers(table);
  for (const i of indexes) {
    if (!tierId || tierId === table?.tierId) delete next[String(i)];
    else next[String(i)] = tierId;
  }
  return Object.keys(next).length ? next : null;
}
