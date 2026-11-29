import { describe, test, expect } from 'vitest';
import {
  curveFromSag, rowFrame, rowNames, rowColours, rowTiers, colourLegend,
} from '../src/app/components/seating/imageImportRows';
import { planToMap } from '../src/app/components/seating/imageImport';
import { buildTables } from '../src/app/organizer/events/[id]/map/draftRules';
import { seatLabels } from '../src/app/components/seating/seatNumbering';
import { rowCurve, seatPositions, toWorld } from '../src/app/components/seating/seatingGeometry';

/**
 * Theatre rows read from a picture → the editor's rows (stage 3 of the
 * owner's theatre plans, 2026-11-28).
 */
const row = (o = {}) => ({
  section: 'Orchestra', block: 'none', row: 'K', seats: 14, start: 2, step: 2, reverse: true,
  a: { x: 10, y: 50 }, b: { x: 30, y: 50 }, m: null,
  runs: [{ from: 28, to: 18, color: '#ff6600' }, { from: 16, to: 2, color: '#888888' }],
  ...o,
});

describe('a row’s shape from three points', () => {
  test('straight when the middle seat is on the line', () => {
    const f = rowFrame(row(), 1000, 1000);
    expect(f.curve).toBe(0);
    expect(f.rotation).toBe(0);
    expect(f.centre).toEqual({ x: 200, y: 500 });
  });

  test('a middle seat behind the ends bends it positively; in front, negatively', () => {
    expect(rowFrame(row({ m: { x: 20, y: 54 } }), 1000, 1000).curve).toBeGreaterThan(0);
    expect(rowFrame(row({ m: { x: 20, y: 46 } }), 1000, 1000).curve).toBeLessThan(0);
  });

  test('the bend is the arc’s angle: a semicircle is 180°, clamped to the editor’s range', () => {
    expect(curveFromSag(100, 50)).toBe(120);
    expect(Math.abs(curveFromSag(100, 13.4) - 60)).toBeLessThanOrEqual(1);
    expect(curveFromSag(100, 0.5)).toBe(0);
  });
});

describe('names, colours and ticket types', () => {
  test('rows with the same letter in one area are named by where they sit', () => {
    const rows = [row({ a: { x: 60, y: 50 }, b: { x: 80, y: 50 } }), row(), row({ a: { x: 35, y: 50 }, b: { x: 55, y: 50 } })];
    const frames = rows.map((r) => rowFrame(r, 1000, 1000));
    const { section, row: letters } = rowNames(rows, frames);
    expect(section).toEqual(['Orchestra Right', 'Orchestra Left', 'Orchestra Centre']);
    expect(letters).toEqual(['K', 'K', 'K']);
  });

  test('a given block names the section; a repeated address gets a number', () => {
    const rows = [row({ block: 'left' }), row({ block: 'left' })];
    const { section, row: letters } = rowNames(rows, rows.map((r) => rowFrame(r, 1000, 1000)));
    expect(section[0]).toBe('Orchestra Left');
    expect(new Set(section.map((s, i) => `${s}|${letters[i]}`)).size).toBe(2);
  });

  test('each seat’s colour by its printed number, through the numbering', () => {
    const colours = rowColours(row());
    // 28 26 24 22 20 18 are orange, 16 … 2 grey; index 1 is seat 28.
    expect(colours.slice(0, 6).every((c) => c === '#ff6600')).toBe(true);
    expect(colours.slice(6).every((c) => c === '#888888')).toBe(true);
    expect(colourLegend([row()])).toEqual([{ color: '#888888', seats: 8 }, { color: '#ff6600', seats: 6 }]);
  });

  test('the row takes its commonest matched type; the others become seat types', () => {
    const colours = rowColours(row());
    expect(rowTiers(colours, {})).toEqual({ tierId: null, seatTiers: null });
    const both = rowTiers(colours, { '#888888': 'std', '#ff6600': 'gold' });
    expect(both.tierId).toBe('std');
    expect(both.seatTiers).toEqual({ 1: 'gold', 2: 'gold', 3: 'gold', 4: 'gold', 5: 'gold', 6: 'gold' });
  });
});

describe('a theatre plan rebuilt', () => {
  const plan = {
    image: { width: 1000, height: 800 },
    room: {}, tables: [], areas: [{ kind: 'stage', label: 'Stage', x: 50, y: 90, w: 30, h: 8, shape: 'rect', border: 'solid' }],
    walls: [], doors: [], texts: [{ text: 'ORCHESTRA', x: 50, y: 70, size: 2 }],
    rows: [
      row({ block: 'left', a: { x: 10, y: 50 }, b: { x: 30, y: 46 }, m: { x: 20, y: 49 } }),
      row({ block: 'centre', row: 'K', start: 101, step: 1, reverse: false, a: { x: 38, y: 45 }, b: { x: 62, y: 45 }, m: { x: 50, y: 46 }, runs: [{ from: 101, to: 114, color: '#888888' }] }),
      row({ block: 'right', start: 1, reverse: false, a: { x: 70, y: 46 }, b: { x: 90, y: 50 }, m: { x: 80, y: 49 }, runs: [{ from: 1, to: 27, color: '#888888' }] }),
    ],
    curves: [{ start: { x: 10, y: 60 }, end: { x: 90, y: 60 }, middle: { x: 50, y: 66 }, dashed: false }],
    seatsDrawn: { square: true, numbers: true, rowLetters: true },
  };

  test('rows come back numbered, bent, sectioned and typed', () => {
    const map = planToMap(plan, { colourTiers: { '#888888': 'std', '#ff6600': 'gold' } });
    const rows = map.tables.filter((t) => t.shape === 'row');
    expect(rows).toHaveLength(3);
    const [left, centre, right] = rows;
    expect(seatLabels(left).slice(0, 3)).toEqual(['28', '26', '24']);
    expect(seatLabels(centre)[0]).toBe('101');
    expect(seatLabels(right).at(-1)).toBe('27');
    expect(left.tierId).toBe('std');
    expect(left.seatTiers).toMatchObject({ 1: 'gold' });
    expect(rowCurve(centre.style)).toBeGreaterThan(0);
    expect(map.sections.map((s) => s.name)).toEqual(['Orchestra Left', 'Orchestra Centre', 'Orchestra Right']);
    expect(map.look).toMatchObject({ seatShape: 'square', seatNumbers: true, rowLabels: true });
    expect(map.report).toMatchObject({ rows: 3, tables: 0 });
    expect(map.zones.some((z) => z.kind === 'curve')).toBe(true);
  });

  test('a row’s first and last seats land where the picture put them', () => {
    const map = planToMap(plan);
    const centre = map.tables.find((t) => t.label === 'Orchestra Centre K');
    const p = toWorld(centre.position, map.world);
    const r = (p.rotation * Math.PI) / 180;
    const pts = seatPositions('row', centre.seatCount, centre.style).map((s) => ({
      x: p.x + s.x * Math.cos(r) - s.y * Math.sin(r), y: p.y + s.x * Math.sin(r) + s.y * Math.cos(r),
    }));
    const k = map.world.width / 1000;
    const close = (got, want) => expect(Math.abs(got - want)).toBeLessThan(map.world.width * 0.03);
    close(pts[0].x, 380 * k);
    close(pts.at(-1).x, 620 * k);
  });

  test('the draft keeps the numbering and the seat types; the picture colours stay out', () => {
    const map = planToMap(plan, { colourTiers: { '#888888': 'std', '#ff6600': 'gold' } });
    const [left] = buildTables(map.tables.filter((t) => t.shape === 'row'), new Set());
    expect(left).toMatchObject({ seatStart: 2, seatStep: 2, seatReverse: true, tierId: 'std' });
    expect(left.seatTiers).toMatchObject({ 1: 'gold' });
    expect('pictureColours' in left).toBe(false);
  });
});
