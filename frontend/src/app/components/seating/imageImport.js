/**
 * ─────────────────────────────────────────────────────────────────────────────
 * A seating map read from a picture (2026-11-19) → the editor's own map.
 *
 * The AI (backend/services/ai/seatingFromImage.js) gives every table, area,
 * wall, door and floor label as a box in PERCENTAGES OF THE PICTURE. This file
 * places them, and the one decision that makes the result look like the
 * picture is the SCALE:
 *
 *   our tables have a real size (seats are 0.55 m apart, seatingGeometry), so
 *   the picture is scaled until its tables are, on the median, the size ours
 *   come out at. Every position is then the picture's position at that scale —
 *   the gaps, the aisles and the walls keep the picture's proportions exactly.
 *
 * Seats per side are kept as counted. A table drawn tall with its seats on the
 * left and right is turned 90° (our long tables run across), and a D-shape or
 * rounded-end table is turned so its curve faces the way the picture's does —
 * with the side counts turned with it, so seat 1 still sits where it was drawn.
 *
 * Pure: no React, no network — tested on plain plans.
 * ─────────────────────────────────────────────────────────────────────────────
 */
import {
  SHAPES, SEAT_RADIUS, TABLE_SCALE, makeWorld, seatPositions, tableBody, toPercent, worldScale,
} from './seatingGeometry';
import { SHAPE_SIDES } from './tableSides';
import { readZones, writeZones } from './layoutZones';
import { cleanLook, cleanHex, inkOn } from './mapStyle';
import { MAX_ZONES } from './venueZones';
import {
  colourLegend, ourChord, rowBox, rowColours, rowFrame, rowNames, rowTiers, sectionsFor,
} from './imageImportRows';

const MAX_TABLES = 400;
const CURVE_ROTATION = { right: 0, bottom: 90, left: 180, top: 270 };

/** World sides [top, right, bottom, left] → a table's own sides when it is turned `r` degrees. */
export function sidesForRotation(world, r) {
  const q = ((Math.round(r / 90) % 4) + 4) % 4;
  return [0, 1, 2, 3].map((i) => world[(i + q) % 4]);
}

function median(list) {
  if (!list.length) return null;
  const s = [...list].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

/** One table of the plan → its shape, turn and seats, before placing. */
function tableShape(t) {
  const shape = SHAPES.includes(t.shape) ? t.shape : 'rect';
  const tall = t.h > t.w * 1.25;
  const allowed = SHAPE_SIDES[shape];
  const drawnSides = (t.sides || [0, 0, 0, 0]).reduce((a, b) => a + b, 0);
  if (!allowed) {
    // Round, oval, high-top, half-moon and rows: one count all the way round.
    const seatCount = Math.max(1, Math.min(60, t.around || drawnSides || t.capacity || 0));
    const rotation = (shape === 'oval' || shape === 'row') && tall ? 90 : 0;
    return { shape, rotation, seatCount, sides: null };
  }
  let rotation = 0;
  if (shape === 'd_shape' || shape === 'rounded_end') rotation = CURVE_ROTATION[t.curve] ?? (tall ? 90 : 0);
  else if (shape !== 'square' && shape !== 'u_shape' && tall) rotation = 90;
  // A capacity printed on the table and no chairs drawn (2026-11-19): that
  // many seats, spread the shape's own way (sides: null).
  if (drawnSides === 0) {
    return { shape, rotation, seatCount: Math.max(1, Math.min(60, t.capacity || 4)), sides: null };
  }
  const local = sidesForRotation(t.sides, rotation);
  // A side this shape cannot seat (a U-shape's open bottom) gives its seats to the top.
  for (let i = 0; i < 4; i += 1) {
    if (!allowed.includes(i) && local[i]) { local[0] += local[i]; local[i] = 0; }
  }
  let seatCount = local.reduce((a, b) => a + b, 0);
  if (seatCount > 60) {
    const k = 60 / seatCount;
    for (let i = 0; i < 4; i += 1) local[i] = Math.floor(local[i] * k);
    seatCount = local.reduce((a, b) => a + b, 0);
  }
  if (seatCount < 1) { local[0] = 1; seatCount = 1; }
  return {
    shape, rotation, seatCount,
    sides: { top: local[0], right: local[1], bottom: local[2], left: local[3] },
  };
}

/** Half the width and height a table takes with its seats, turned as placed. */
function footprint(s) {
  const style = s.sides ? { sides: s.sides } : null;
  const body = tableBody(s.shape, s.seatCount, style);
  const pts = seatPositions(s.shape, s.seatCount, style);
  let hw = body.width / 2; let hh = body.height / 2;
  for (const p of pts) { hw = Math.max(hw, Math.abs(p.x) + SEAT_RADIUS); hh = Math.max(hh, Math.abs(p.y) + SEAT_RADIUS); }
  return s.rotation % 180 === 90 ? { hw: hh, hh: hw } : { hw, hh };
}

/** The smallest units-per-pixel at which no two tables (with seats) overlap. */
function clearance(shaped, imgW, imgH) {
  const items = shaped.map(({ t, s }) => ({ x: t.x / 100 * imgW, y: t.y / 100 * imgH, ...footprint(s) }));
  let need = 0;
  for (let i = 0; i < items.length; i += 1) {
    for (let j = i + 1; j < items.length; j += 1) {
      const a = items[i]; const b = items[j];
      const dx = Math.abs(a.x - b.x); const dy = Math.abs(a.y - b.y);
      const kx = dx > 0.5 ? (a.hw + b.hw + 2) / dx : Infinity;
      const ky = dy > 0.5 ? (a.hh + b.hh + 2) / dy : Infinity;
      const pair = Math.min(kx, ky);
      if (Number.isFinite(pair)) need = Math.max(need, pair);
    }
  }
  return need;
}

/**
 * A chairless plan's scale: units per picture pixel `k`, and each table's own
 * size factor so that the table WITH its seats fits inside its drawn box.
 *
 * `need` is, per table, the units-per-pixel at which it exactly fits its box
 * at size 1. `k` is the median of those, so a typical table is drawn at its
 * natural size; then each table is sized `k / need` (50–150 %, the editor's
 * own range, seatingGeometry.TABLE_SCALE). If even the smallest size leaves
 * some tables too big for their boxes, `k` grows just enough for them — never
 * past twice the median, so one mis-read box cannot blow the room up.
 */
function fitScales(shaped, imgW, imgH) {
  const needs = shaped.map(({ t, s }) => {
    const f = footprint(s);
    const bw = Math.max(2, (Number(t.w) || 0) / 100 * imgW);
    const bh = Math.max(2, (Number(t.h) || 0) / 100 * imgH);
    return Math.max((f.hw * 2) / bw, (f.hh * 2) / bh);
  });
  const mid = median(needs) || 1;
  const k = Math.min(mid * 2, Math.max(mid, ...needs.map((n) => n * TABLE_SCALE.min)));
  return { k, needs };
}

/** Each table's size at the final scale `k` (after the world's own limits). */
const scalesAt = (needs, k) => needs.map((n) => Math.min(TABLE_SCALE.max, Math.max(TABLE_SCALE.min, k / n)));

/** Unique, non-empty labels, as the API requires. */
function labeller() {
  const taken = new Set();
  let n = 0;
  return (wanted) => {
    let base = String(wanted || '').trim().slice(0, 36);
    if (!base) { do { n += 1; base = `T${n}`; } while (taken.has(base.toLowerCase())); }
    let label = base;
    for (let i = 2; taken.has(label.toLowerCase()); i += 1) label = `${base} (${i})`;
    taken.add(label.toLowerCase());
    return label;
  };
}

/**
 * THE ROOM ENCLOSES WHAT IS IN IT (2026-11-19). On the owner's "Ladies Night"
 * plan the model drew the bottom wall level with the middle rows, and the
 * last four rows, T60 and the entrance came out OUTSIDE the room. The tables'
 * places are the more reliable reading, so the room's outer walls move out
 * to enclose every table and area — a wall end on the outline's left, right,
 * top or bottom edge moves with that edge, and a door on it moves too. Inner
 * walls are left where they are. Words outside the room (the poster's title,
 * a caption under the frame) are not part of the floor and are dropped.
 *
 * All in the plan's own percentages, before anything is placed. Fewer than
 * three walls is not a room outline, and is left alone.
 */
export function encloseRoom(plan) {
  const walls = plan.walls || [];
  if (walls.length < 3) return plan;
  const inside = [
    ...(plan.tables || []), ...(plan.rows || []).map(rowBox), ...(plan.areas || []).filter((a) => a.kind !== 'decor'),
  ];
  if (inside.length === 0) return plan;
  const m = 2;      // margin, % of the picture
  const tol = 1.5;  // how near an end must be to an edge to belong to it
  const wb = {
    minX: Math.min(...walls.flatMap((w) => [w.x1, w.x2])), maxX: Math.max(...walls.flatMap((w) => [w.x1, w.x2])),
    minY: Math.min(...walls.flatMap((w) => [w.y1, w.y2])), maxY: Math.max(...walls.flatMap((w) => [w.y1, w.y2])),
  };
  const cb = {
    minX: Math.min(...inside.map((o) => o.x - o.w / 2)), maxX: Math.max(...inside.map((o) => o.x + o.w / 2)),
    minY: Math.min(...inside.map((o) => o.y - o.h / 2)), maxY: Math.max(...inside.map((o) => o.y + o.h / 2)),
  };
  const clamp = (v) => Math.min(100, Math.max(0, v));
  const nb = {
    minX: clamp(Math.min(wb.minX, cb.minX - m)), maxX: clamp(Math.max(wb.maxX, cb.maxX + m)),
    minY: clamp(Math.min(wb.minY, cb.minY - m)), maxY: clamp(Math.max(wb.maxY, cb.maxY + m)),
  };
  const moveX = (x) => (Math.abs(x - wb.minX) <= tol ? nb.minX : Math.abs(x - wb.maxX) <= tol ? nb.maxX : x);
  const moveY = (y) => (Math.abs(y - wb.minY) <= tol ? nb.minY : Math.abs(y - wb.maxY) <= tol ? nb.maxY : y);
  const within = (o) => o.x >= nb.minX - m && o.x <= nb.maxX + m && o.y >= nb.minY - m && o.y <= nb.maxY + m;
  return {
    ...plan,
    // Decorations outside the room (flowers, photos round a poster) go with
    // the words outside it; every other area is inside by construction.
    areas: (plan.areas || []).filter((a) => a.kind !== 'decor' || within(a)),
    walls: walls.map((w) => ({ x1: moveX(w.x1), y1: moveY(w.y1), x2: moveX(w.x2), y2: moveY(w.y2) })),
    doors: (plan.doors || []).map((d) => ({ ...d, x: moveX(d.x), y: moveY(d.y) })),
    texts: (plan.texts || []).filter(within),
  };
}

/**
 * The plan → `{ tables, zones, world, look, sections, report }` for
 * `useMapDraft.loadMap`. `tables` are draft specs (label, shape, seatCount,
 * position, style — and, for theatre rows, numbering and ticket types).
 *
 * `colourTiers` (2026-11-28): the organizer's matching of the picture's seat
 * colours to ticket types, `{ "#rrggbb": tierId }`, made in the review.
 */
export function planToMap(input, { colourTiers = {} } = {}) {
  const plan = encloseRoom(input || {});
  const imgW = Math.max(1, Number(plan?.image?.width) || 1600);
  const imgH = Math.max(1, Number(plan?.image?.height) || 1000);
  const px = (pct, side) => (Number(pct) || 0) / 100 * side;

  const shaped = (plan.tables || []).slice(0, MAX_TABLES).map((t) => ({ t, s: tableShape(t) }));
  // Theatre rows (imageImportRows.js), within what is left of the 400.
  const rows = (plan.rows || []).slice(0, Math.max(0, MAX_TABLES - shaped.length))
    .map((r) => ({ ...r, seats: Math.max(1, Math.min(60, Math.round(Number(r.seats) || 1))) }));
  const frames = rows.map((r) => rowFrame(r, imgW, imgH));
  // A row is matched by its length: our row of that many seats, bent the
  // same way, against the line from its first seat to its last.
  const rowRatios = rows.map((r, i) => (r.seats > 1 && frames[i].chord > 2 ? ourChord(r.seats, frames[i].curve) / frames[i].chord : null))
    .filter((v) => v && Number.isFinite(v));

  // Units per picture pixel: the median of (our table's long side ÷ the drawn one's).
  const ratios = shaped.map(({ t, s }) => {
    const body = tableBody(s.shape, s.seatCount, s.sides ? { sides: s.sides } : null);
    // A box drawn with no chairs (a printed "8p") stands for the table AND its
    // guests, so it is matched to our table with its seats; a drawn table
    // with chairs outside it is matched to our table alone (2026-11-19).
    const chairless = !s.sides && !t.around && !(t.sides || []).some(Boolean);
    const f = chairless ? footprint(s) : null;
    const ours = chairless ? Math.max(f.hw, f.hh) * 2 : Math.max(body.width, body.height);
    const drawn = Math.max(px(t.w, imgW), px(t.h, imgH));
    return drawn > 2 ? ours / drawn : null;
  }).filter((r) => r && Number.isFinite(r));
  const base = median([...ratios, ...rowRatios]) || 1000 / imgW;
  // Our seats are a fixed size, often larger beside a table than the dots in
  // a drawing: rows drawn close together would then overlap. So the scale
  // grows until no two tables' seats collide — but never past 1.6× the size
  // match, so one mis-measured table cannot blow the whole room up.
  // A plan that draws no chairs (capacities printed, 2026-11-19) draws its
  // tables as thin boxes — a "14p" box three times as long as it is deep —
  // where ours, with a chair on both long sides, is nearly twice as deep, so
  // its rows need more room: up to 3.2×. Positions keep the picture's layout.
  const chairlessPlan = shaped.length > 0
    && shaped.filter(({ t }) => !t.around && !(t.sides || []).some(Boolean)).length * 2 > shaped.length;
  // A CHAIRLESS plan is not spread at all (2026-11-19, the owner on the 3.2×
  // version: "very terrible, not real seats"): the room shrank every table to
  // a speck. Each table is instead SIZED to fit the box it fills in the
  // picture (`fitScales`), so the room keeps the picture's proportions and the
  // boxes, which do not overlap in the picture, keep the seats apart.
  const fit = chairlessPlan ? fitScales(shaped, imgW, imgH) : null;
  let k = fit ? fit.k : Math.max(base, Math.min(base * 1.6, clearance(shaped, imgW, imgH)));
  // The world has to be at least the default room and at most a stadium.
  k = Math.max(k, 1000 / imgW, 700 / imgH);
  k = Math.min(k, 10000 / imgW, 10000 / imgH);
  const world = makeWorld(Math.round(imgW * k), Math.round(imgH * k));
  const fitted = fit ? scalesAt(fit.needs, k) : null;
  const at = (x, y) => toPercent(px(x, imgW) * k, px(y, imgH) * k, world);
  const units = (pctW, side) => px(pctW, side) * k;

  const room = plan.room || {};
  const label = labeller();
  // The tables' outline colour, as printed (gold round dark teal on the
  // owner's plan), and a name colour that reads on the table's own fill: the
  // map's label colour is for the floor, and was dark on dark tables.
  const border = cleanHex(room.tableBorder);
  const tableFill = cleanHex(room.table);
  const tables = shaped.map(({ t, s }, i) => {
    const style = {};
    if (s.sides) style.sides = s.sides;
    const fill = cleanHex(t.fill);
    if (fill && fill !== tableFill) style.fill = fill;
    if (!style.fill && tableFill) style.labelColor = inkOn(tableFill);
    if (border) { style.stroke = border; style.strokeWidth = 2.5; }
    const scale = fitted ? fitted[i] : 1;
    if (Math.abs(scale - 1) >= 0.03) style.scale = Math.round(scale * 100) / 100;
    return {
      label: label(t.label),
      shape: s.shape,
      seatCount: s.seatCount,
      position: { ...at(t.x, t.y), rotation: s.rotation },
      style: Object.keys(style).length ? style : null,
    };
  });

  // THEATRE ROWS (2026-11-28): placed, bent, numbered and named as read.
  const names = rowNames(rows, frames);
  const rowEntries = rows.map((r, i) => {
    const f = frames[i];
    const colours = rowColours(r);
    const { tierId, seatTiers } = rowTiers(colours, colourTiers);
    const name = label(`${names.section[i]} ${names.row[i]}`);
    return {
      label: name,
      section: names.section[i],
      row: names.row[i],
      spec: {
        label: name,
        shape: 'row',
        seatCount: r.seats,
        position: { ...toPercent(f.centre.x * k, f.centre.y * k, world), rotation: f.rotation },
        style: f.curve ? { curve: f.curve } : null,
        ...(r.start != null && r.start !== 1 ? { seatStart: r.start } : {}),
        ...(r.step === 2 ? { seatStep: 2 } : {}),
        ...(r.reverse ? { seatReverse: true } : {}),
        ...(tierId ? { tierId } : {}),
        ...(seatTiers ? { seatTiers } : {}),
        // The picture's own seat colours, for the review's preview only
        // (buildTables keeps only what a table has).
        pictureColours: colours,
      },
    };
  });
  tables.push(...rowEntries.map((e) => e.spec));

  // Walls a room's border can be seen as at the whole-room view: about 0.7 %
  // of its width (they were a hairline at 4–6 units in a large world).
  const thick = Math.min(24, Math.max(6, world.width * 0.007, 6 * worldScale(world)));
  const zones = [];
  // CURVED LINES (2026-11-28): a balcony's front, the stage apron. The arc is
  // drawn bowing toward the zone's −y (StyledZoneShape.curvePath), so a line
  // whose middle sits on the other side is turned half a turn.
  for (const c of plan.curves || []) {
    const a = { x: px(c.start?.x, imgW), y: px(c.start?.y, imgH) };
    const b = { x: px(c.end?.x, imgW), y: px(c.end?.y, imgH) };
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const m = c.middle ? { x: px(c.middle.x, imgW), y: px(c.middle.y, imgH) } : mid;
    const rot = Math.atan2(b.y - a.y, b.x - a.x);
    const sag = (m.x - mid.x) * -Math.sin(rot) + (m.y - mid.y) * Math.cos(rot);
    zones.push({
      kind: 'curve',
      ...toPercent(((mid.x + m.x) / 2) * k, ((mid.y + m.y) / 2) * k, world),
      w: Math.hypot(b.x - a.x, b.y - a.y) * k,
      h: Math.max(1, Math.abs(sag) * k),
      rotation: (((rot * 180) / Math.PI + (sag > 0 ? 180 : 0)) % 360 + 360) % 360,
      strokeWidth: Math.max(2, Math.round(thick * 0.5)),
      ...(c.dashed ? { strokeStyle: 'dashed' } : {}),
    });
  }
  for (const a of plan.areas || []) {
    zones.push({
      kind: a.kind,
      label: a.label || '',
      ...at(a.x, a.y),
      w: units(a.w, imgW),
      h: units(a.h, imgH),
      rotation: 0,
      shape: a.kind === 'decor' ? 'rings' : a.shape,
      ...(a.fill ? { fill: a.fill, fillOpacity: 1 } : {}),
      strokeStyle: a.border || 'solid',
      ...(a.sublabel ? { sublabel: a.sublabel } : {}),
      showIcon: false,
      // A shape with no words in the picture has none on the map either.
      ...(a.label ? {} : { showLabel: false }),
    });
  }
  for (const w of plan.walls || []) {
    const x1 = px(w.x1, imgW) * k; const y1 = px(w.y1, imgH) * k;
    const x2 = px(w.x2, imgW) * k; const y2 = px(w.y2, imgH) * k;
    const len = Math.hypot(x2 - x1, y2 - y1);
    zones.push({
      kind: 'wall',
      ...toPercent((x1 + x2) / 2, (y1 + y2) / 2, world),
      w: len + thick,
      h: thick,
      rotation: ((Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI + 360) % 360,
    });
  }
  for (const d of plan.doors || []) {
    zones.push({
      kind: 'door_gap', label: d.label || 'Door',
      ...at(d.x, d.y),
      w: Math.max(12, units(d.size, imgW)),
      h: thick + 4,
      rotation: d.vertical ? 90 : 0,
    });
  }
  for (const t of plan.texts || []) {
    const font = Math.max(8, units(t.size, imgH) / 0.7);
    zones.push({
      kind: 'text', label: t.text,
      ...at(t.x, t.y),
      w: Math.max(20, t.text.length * font * 0.62 + 10),
      h: Math.max(10, font / 0.62),
      rotation: 0,
    });
  }

  // Through the same reader and writer as a saved map: clamped, with ids.
  const clean = readZones(writeZones({ world }, zones.slice(0, MAX_ZONES).map((z, i) => ({ id: `img-${i}`, ...z }))))
    .map((z) => ({ ...z, id: `z_img_${Date.now().toString(36)}_${z.id}` }));

  const seatColors = (plan.seatColors || []).map(cleanHex).filter(Boolean);
  const drawn = plan.seatsDrawn || {};
  const look = cleanLook({
    floor: room.floor, wall: room.wall, table: room.table, label: room.label,
    seat: seatColors[0], accent: seatColors[1], font: 'bold',
    // Drawn the way the picture draws them (2026-11-28): square seats, their
    // numbers on them, the row letters at the ends.
    ...(drawn.square ? { seatShape: 'square' } : {}),
    ...(drawn.numbers ? { seatNumbers: true } : {}),
    ...(drawn.rowLetters ? { rowLabels: true } : {}),
  });

  return {
    tables,
    zones: clean,
    world,
    look,
    // The rows' sections, so seats are addressed "Section · Row · Seat".
    sections: sectionsFor(rowEntries),
    report: {
      tables: tables.length - rowEntries.length,
      rows: rowEntries.length,
      // The picture's seat colours, commonest first, to match to ticket types.
      colours: colourLegend(rows),
      seats: tables.reduce((n, t) => n + t.seatCount, 0),
      areas: (plan.areas || []).length,
      walls: (plan.walls || []).length,
      doors: (plan.doors || []).length,
      cut: (plan.tables || []).length > MAX_TABLES ? (plan.tables.length - MAX_TABLES) : 0,
      // Named tables with no seat count readable: given 4 seats, to check.
      guessed: shaped.filter(({ t }) => t.guessed).map(({ t }) => t.label).filter(Boolean),
    },
  };
}
