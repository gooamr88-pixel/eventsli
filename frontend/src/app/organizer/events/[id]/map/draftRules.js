/**
 * ─────────────────────────────────────────────────────────────────────────────
 * What the editor refuses BEFORE the round trip, and how it names things.
 *
 * Split out of `useMapDraft` when the draft grew zones, multi-select and bulk
 * operations: the hook is state machinery, and this is the rule book. They
 * change for entirely different reasons — a rule moves when the API's
 * validation moves, the machinery moves when the interaction does.
 *
 * EVERY RULE HERE MIRRORS ONE THE API ALREADY ENFORCES. That duplication is
 * deliberate and is the point: the server's messages are accurate but they
 * arrive after a save that looked like it was working, and a save is a full
 * replace of a four-hundred-table room. Being told "two tables are both called
 * T7" while the Save button is still enabled is worth a second copy of the rule.
 *
 * Nothing here is the only enforcement of anything. If a rule below is wrong,
 * the save is still refused — correctly, just later and less kindly.
 * ─────────────────────────────────────────────────────────────────────────────
 */
import { SHAPES } from '../../../../components/seating/seatingGeometry';
import { BOOTH_KIND, MAX_ZONES } from '../../../../components/seating/venueZones';
import { MAX_BOOTHS } from '../../../../components/seating/boothZones';
import { readNumbering, seatLabel } from '../../../../components/seating/seatNumbering';

/** The API's own ceilings (`venueService.js`), mirrored. */
export const MAX_TABLES = 400;
export const MAX_SEATS_PER_TABLE = 60;

/**
 * Everything wrong with the draft, in the order an organizer would want to fix
 * it: the things that name a specific table first, the global ceilings last.
 *
 * Zones are validated far more loosely than tables, and that asymmetry is
 * correct rather than an oversight. A table is stock — a bad one becomes a
 * ticket somebody holds. A zone is a rectangle in a JSON blob that `readZones`
 * sanitises on the way back in; the worst a bad one can do is look wrong.
 */
export function mapProblems(tables, zones) {
  const out = [];

  const duplicates = duplicateLabels(tables);
  if (duplicates.length > 0) {
    out.push(`Two tables share a name: ${duplicates.join(', ')}. Names must be unique.`);
  }
  if (tables.some((t) => !String(t.label || '').trim())) {
    out.push('Every table needs a name.');
  }
  if (tables.some((t) => !Number.isInteger(Number(t.seatCount))
    || t.seatCount < 1 || t.seatCount > MAX_SEATS_PER_TABLE)) {
    out.push(`Seats per table must be between 1 and ${MAX_SEATS_PER_TABLE}.`);
  }
  if (tables.some((t) => !SHAPES.includes(t.shape))) {
    out.push('A table has a shape the map cannot draw.');
  }
  // A private table with no password typed and none stored has never had one —
  // the database refuses it (private_needs_password). This was `!t.id`, so a
  // SAVED public table switched to private without a password got past here
  // and failed the save with a constraint error instead of this sentence.
  const noPassword = tables.filter((t) => t.isPrivate && !t.password && !t.hasPassword);
  if (noPassword.length) {
    out.push(noPassword.length === 1
      ? `Private table ${noPassword[0].label || ''} needs a password before it can be saved.`.replace('  ', ' ')
      : `${noPassword.length} private tables need a password before they can be saved (${noPassword.slice(0, 5).map((t) => t.label).join(', ')}${noPassword.length > 5 ? '…' : ''}).`);
  }
  // THEATRE NUMBERING (2026-11-28): a booked seat keeps the number on its
  // ticket, so numbering that would change one is refused (save_venue_map).
  const renumbered = tables.filter((t) => renumbersBooked(t));
  if (renumbered.length) {
    out.push(`${renumbered.slice(0, 5).map((t) => t.label).join(', ')}${renumbered.length > 5 ? '…' : ''} ${renumbered.length === 1 ? 'has' : 'have'} booked seats, so ${renumbered.length === 1 ? 'its' : 'their'} seat numbers can’t change. Put the numbering back, or add a new row.`);
  }
  if (tables.length > MAX_TABLES) out.push(`A map holds at most ${MAX_TABLES} tables.`);
  // Vendor booths are counted apart: they are saved to the vendor floor plan,
  // whose own ceiling is far higher than the seat map blob's (boothZones.js).
  const booths = (zones || []).filter((z) => z.kind === BOOTH_KIND).length;
  if ((zones?.length || 0) - booths > MAX_ZONES) out.push(`A map holds at most ${MAX_ZONES} venue zones.`);
  if (booths > MAX_BOOTHS) out.push(`A map holds at most ${MAX_BOOTHS} vendor booths.`);
  if ((zones || []).some((z) => z.kind === BOOTH_KIND && String(z.label || '').trim().length > 12)) {
    out.push('A booth code can be at most 12 characters.');
  }

  return out;
}

/** True when this table's numbering, as drafted, would give a booked seat a
 *  number other than the one on its ticket. */
export function renumbersBooked(table) {
  const booked = table?.bookedSeats || [];
  if (booked.length === 0) return false;
  const n = readNumbering(table);
  return booked.some((s) => s.index <= table.seatCount && seatLabel(n, table.seatCount, s.index) !== s.number);
}

/** Duplicate labels are the one thing the API refuses that a person cannot see
 *  coming, so it is surfaced before Save rather than after. */
export function duplicateLabels(tables) {
  const seen = new Map();
  for (const t of tables) {
    const key = String(t.label || '').trim().toLowerCase();
    seen.set(key, (seen.get(key) || 0) + 1);
  }
  return [...seen.entries()].filter(([, n]) => n > 1).map(([label]) => label);
}

/**
 * The next free `T…` label.
 *
 * `taken` is passed in rather than recomputed, because adding twenty tables at
 * once would otherwise rebuild the set twenty times and — far worse — hand out
 * the same name twenty times, since none of them are in the list yet. The
 * caller adds each name as it goes.
 */
export function nextLabel(taken) {
  for (let n = 1; n <= MAX_TABLES + 1; n += 1) {
    const candidate = `T${n}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
  return `T${Date.now()}`;
}

/**
 * A label for a copy of something, or for the nth of a batch.
 *
 * "Stage" → "Stage 2" → "Stage 3", not "Stage copy copy". An organizer
 * duplicating a bar four times wants bars numbered 1–4, which is what they
 * would have typed, and the trailing number is how every one of these ends up
 * named anyway.
 *
 * `taken` is case-insensitive because the table labels it guards are — the API
 * treats "vip" and "VIP" as the same name and refuses the pair.
 */
export function numberedLabel(base, taken) {
  const stem = String(base || '').replace(/\s*\d+$/, '').trim() || 'Area';
  for (let n = 2; n <= 999; n += 1) {
    const candidate = `${stem} ${n}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
  return `${stem} ${Date.now()}`;
}

/**
 * New table rows from specs, naming any that arrive unnamed against `taken`
 * (which grows as it goes, so a batch cannot collide with itself).
 */
export function buildTables(specs, taken) {
  const stamp = Date.now();
  return specs.map((spec, i) => {
    const label = String(spec?.label || '').trim() || nextLabel(taken);
    taken.add(label.toLowerCase());
    return {
      // No `id`: the API reads its absence as "create". A client-generated
      // one would be sent as an existing row to update and match nothing.
      localKey: `new-${stamp}-${i}-${Math.random().toString(36).slice(2, 8)}`,
      label,
      seatCount: clampSeats(spec?.seatCount ?? 8),
      priceCents: spec?.priceCents ?? null,
      isPrivate: false,
      shape: spec?.shape || 'round',
      categoryId: spec?.categoryId ?? null,
      tierId: spec?.tierId ?? null,
      seatPriceCents: null,
      // A row built curved by the section builder (2026-11-28), or a table
      // from a template, arrives with its style.
      ...(spec?.style && typeof spec.style === 'object' ? { style: spec.style } : {}),
      // Theatre numbering from the section builder (2026-11-28).
      ...(spec?.seatStart != null && spec.seatStart !== 1 ? { seatStart: spec.seatStart } : {}),
      ...(spec?.seatStep === 2 ? { seatStep: 2 } : {}),
      ...(spec?.seatReverse ? { seatReverse: true } : {}),
      // Seats with their own ticket type, from a picture's colours.
      ...(spec?.seatTiers && typeof spec.seatTiers === 'object' && Object.keys(spec.seatTiers).length ? { seatTiers: spec.seatTiers } : {}),
      position: {
        x: clamp(Number(spec?.position?.x) || 0, 0, 100),
        y: clamp(Number(spec?.position?.y) || 0, 0, 100),
        rotation: Number(spec?.position?.rotation) || 0,
      },
    };
  });
}

/** Matches the database: `seat_count INT CHECK (seat_count BETWEEN 1 AND 60)`. */
function clampSeats(n) {
  const v = Math.round(Number(n) || 0);
  return Math.min(MAX_SEATS_PER_TABLE, Math.max(1, v));
}

function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}
