/**
 * ─────────────────────────────────────────────────────────────────────────────
 * THEATRE ROWS READ FROM A PICTURE (2026-11-28, stage 3 of the owner's theatre
 * plans) → the editor's rows, with their bend, numbering, section and colours.
 *
 * The AI (backend/services/ai/seatingFromImage.js, `cleanRow`) gives each row
 * three points in PERCENT OF THE PICTURE — its leftmost seat `a`, rightmost
 * seat `b` and middle seat `m` — plus its section and block, its letter, its
 * numbering (start, step, reverse) and runs of seat colours by printed number.
 *
 *   rotation   the line from a to b
 *   curve      how far m sits off that line, as an arc's angle (seatingGeometry
 *              rowCurve: positive when the middle is behind the ends)
 *   centre     halfway between m and the middle of a–b — where a bent row's
 *              stored point is (seatingGeometry.seatPositions)
 *   section    "Orchestra Left": the area and its block; rows with the same
 *              letter in one area are told apart by where they are
 *   colours    each seat's picture colour; matched to ticket types by the
 *              organizer in the review (`colourTiers`), the row takes its
 *              commonest type and the rest become seats with their own type
 *
 * Pure: no React, no network.
 * ─────────────────────────────────────────────────────────────────────────────
 */
import { ROW_CURVE, SEAT_PITCH, tableBody } from './seatingGeometry';
import { studioId } from '../venue/venueModel';

const MAX_SECTION = 24;
const BLOCK_NAMES = { left: 'Left', centre: 'Centre', right: 'Right' };

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** The angle a row's arc turns through, from its chord and its sag (same units). */
export function curveFromSag(chord, sag) {
  if (!(chord > 0) || Math.abs(sag) < chord * 0.015) return 0;
  const s = Math.abs(sag);
  const radius = (chord * chord / 4 + s * s) / (2 * s);
  let theta = 2 * Math.asin(Math.min(1, chord / (2 * radius)));
  if (s > chord / 2) theta = 2 * Math.PI - theta;
  return clamp(Math.round((theta * 180) / Math.PI) * Math.sign(sag), ROW_CURVE.min, ROW_CURVE.max);
}

/**
 * A row's frame in picture PIXELS: its chord, sag, rotation (degrees), bend
 * and centre. The middle seat defaults to the chord's middle (a straight row).
 */
export function rowFrame(row, imgW, imgH) {
  const p = (q) => ({ x: (Number(q?.x) || 0) / 100 * imgW, y: (Number(q?.y) || 0) / 100 * imgH });
  const a = p(row.a);
  const b = p(row.b);
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const m = row.m ? p(row.m) : mid;
  const chord = Math.hypot(b.x - a.x, b.y - a.y);
  const rot = chord > 0 ? Math.atan2(b.y - a.y, b.x - a.x) : 0;
  // The row's own +y (behind it), in a y-down picture.
  const sag = (m.x - mid.x) * -Math.sin(rot) + (m.y - mid.y) * Math.cos(rot);
  return {
    chord,
    sag,
    rotation: Math.round(((rot * 180) / Math.PI) * 100) / 100,
    curve: Number(row.seats) > 1 ? curveFromSag(chord, sag) : 0,
    centre: { x: (mid.x + m.x) / 2, y: (mid.y + m.y) / 2 },
  };
}

/** Our row's chord in world units — what the picture's row is matched to. */
export function ourChord(seatCount, curve) {
  const body = tableBody('row', seatCount, curve ? { curve } : null);
  return Math.max(0, body.width - SEAT_PITCH);
}

/** A row's box in percent of the picture, for `encloseRoom`. */
export function rowBox(row) {
  const pts = [row.a, row.b, row.m].filter(Boolean);
  const xs = pts.map((q) => q.x); const ys = pts.map((q) => q.y);
  const x0 = Math.min(...xs); const x1 = Math.max(...xs);
  const y0 = Math.min(...ys); const y1 = Math.max(...ys);
  return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/**
 * Each row's section name and row name, so that no two rows share a seat
 * address (save_venue_map refuses that): "Orchestra Left" + "K". Rows the
 * model gave no block, with the same letter in the same area, are named by
 * where they sit, left to right — Left/Right, Left/Centre/Right, or 1, 2, 3.
 */
export function rowNames(rows, frames) {
  const base = rows.map((r) => {
    const area = String(r.section || '').trim() || 'Seats';
    const block = BLOCK_NAMES[r.block];
    return (block ? `${area} ${block}` : area).slice(0, MAX_SECTION);
  });
  const letters = rows.map((r, i) => String(r.row || '').trim() || String(i + 1));
  const groups = new Map();
  rows.forEach((_, i) => {
    const key = `${base[i].toLowerCase()}|${letters[i].toLowerCase()}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(i);
  });
  const section = [...base];
  for (const list of groups.values()) {
    // Only rows the model gave no block are told apart by place: a row that
    // has one already says where it is, and two of them with one address is
    // a misread letter, numbered below.
    if (list.length < 2 || list.some((i) => BLOCK_NAMES[rows[i].block])) continue;
    const order = [...list].sort((i, j) => frames[i].centre.x - frames[j].centre.x);
    const words = order.length === 2 ? ['Left', 'Right'] : order.length === 3 ? ['Left', 'Centre', 'Right'] : null;
    order.forEach((i, n) => {
      section[i] = `${base[i]} ${words ? words[n] : n + 1}`.slice(0, MAX_SECTION);
    });
  }
  // Still the same address (a misread letter): the later row gets a number.
  const used = new Set();
  const row = letters.map((l, i) => {
    let name = l.slice(0, 8);
    for (let n = 2; used.has(`${section[i].toLowerCase()}|${name.toLowerCase()}`); n += 1) name = `${l}${n}`.slice(0, 8);
    used.add(`${section[i].toLowerCase()}|${name.toLowerCase()}`);
    return name;
  });
  return { section, row };
}

/** Each seat's picture colour, by index (null where no run covers it). */
export function rowColours(row) {
  const n = Math.max(1, Number(row.seats) || 1);
  const step = row.step === 2 ? 2 : 1;
  const start = Number(row.start) || 1;
  const out = Array(n).fill(null);
  const indexOf = (v) => {
    const i = row.reverse ? (start + (n - 1) * step - v) / step + 1 : (v - start) / step + 1;
    return Number.isInteger(i) && i >= 1 && i <= n ? i : null;
  };
  for (const run of row.runs || []) {
    const lo = Math.min(run.from, run.to);
    const hi = Math.max(run.from, run.to);
    for (let v = lo; v <= hi; v += step) {
      const i = indexOf(v);
      if (i) out[i - 1] = run.color;
    }
  }
  return out;
}

/**
 * The row's ticket type and its seats' own types, from the organizer's
 * colour → ticket type choices: the commonest matched type for the row, the
 * others for their seats. `{ tierId, seatTiers }`, nulls when nothing matched.
 */
export function rowTiers(colours, colourTiers = {}) {
  const tiers = colours.map((c) => (c && colourTiers[c]) || null);
  const counts = new Map();
  for (const t of tiers) if (t) counts.set(t, (counts.get(t) || 0) + 1);
  if (counts.size === 0) return { tierId: null, seatTiers: null };
  const tierId = [...counts.entries()].sort((p, q) => q[1] - p[1])[0][0];
  const seatTiers = {};
  tiers.forEach((t, i) => { if (t && t !== tierId) seatTiers[String(i + 1)] = t; });
  return { tierId, seatTiers: Object.keys(seatTiers).length ? seatTiers : null };
}

/** The colours seats are drawn in, commonest first: `[{ color, seats }]`. */
export function colourLegend(rows) {
  const count = new Map();
  for (const r of rows) for (const c of rowColours(r)) if (c) count.set(c, (count.get(c) || 0) + 1);
  return [...count.entries()].sort((p, q) => q[1] - p[1]).map(([color, seats]) => ({ color, seats }));
}

/** The studio's sections for these rows: `[{ id, name, rows: [{ table, row }] }]`. */
export function sectionsFor(entries) {
  const by = new Map();
  for (const e of entries) {
    if (!by.has(e.section)) by.set(e.section, { id: studioId('s'), name: e.section, rows: [] });
    by.get(e.section).rows.push({ table: e.label, row: e.row });
  }
  return [...by.values()];
}
