import { describe, test, expect } from 'vitest';
import { render } from '@testing-library/react';
import {
  SEAT_PITCH, ROW_CURVE, rowCurve, rowEnds, rowMiddleOffset, seatPositions, tableBody, toWorld, uprightTurn, WORLD,
} from '../src/app/components/seating/seatingGeometry';
import {
  cleanLook, cleanTableStyle, hasLookColours, seatDisplay, withSeatDisplay,
} from '../src/app/components/seating/mapStyle';
import { curvePath } from '../src/app/components/seating/StyledZoneShape';
import { rowLetterOf, showsNumbers, NUMBER_MIN_PX } from '../src/app/components/seating/SeatGlyph';
import SeatMapCanvas from '../src/app/components/seating/SeatMapCanvas';
import EditableTable from '../src/app/organizer/events/[id]/map/EditableTable';
import ZoneShape from '../src/app/components/seating/ZoneShape';
import { buildSection } from '../src/app/organizer/events/[id]/map/studio/sectionBuilder';
import { buildSceneModel } from '../src/app/components/venue/sceneModel';
import { ZONES, ROOM_KINDS } from '../src/app/components/seating/venueZones';

/**
 * Theatre seating, stage 1 (owner, 2026-11-28, with two professional theatre
 * plans: "why we do not have the complete ability to create professionally as
 * this"). Curved rows, slanted and aligned sections, square seats with their
 * numbers, row letters at both ends, and curved lines for rails and stage edges.
 */
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

describe('a curved row', () => {
  test('straight unless asked: no curve, or 0, draws exactly as before', () => {
    const straight = seatPositions('row', 8, null);
    expect(seatPositions('row', 8, { curve: 0 })).toEqual(straight);
    expect(straight.every((p) => p.y === 0 && p.angle === 0)).toBe(true);
  });

  test('its seats stay a seat apart along the arc, symmetric, ends forward', () => {
    const pts = seatPositions('row', 11, { curve: 60 });
    expect(pts).toHaveLength(11);
    // Neighbours are a chord of one pitch of arc: a hair under the pitch.
    for (let i = 1; i < pts.length; i += 1) {
      const d = dist(pts[i - 1], pts[i]);
      expect(d).toBeLessThanOrEqual(SEAT_PITCH + 0.01);
      expect(d).toBeGreaterThan(SEAT_PITCH * 0.98);
    }
    // Mirror image about the middle seat.
    expect(pts[0].x).toBeCloseTo(-pts[10].x, 2);
    expect(pts[0].y).toBeCloseTo(pts[10].y, 2);
    // Positive bend: the ends come forward (−y, toward the stage).
    expect(pts[0].y).toBeLessThan(pts[5].y);
    // Each seat turns to face the arc's centre: the right end turns left.
    expect(pts[10].angle).toBeLessThan(0);
    expect(pts[0].angle).toBeGreaterThan(0);
  });

  test('a negative bend pushes the ends back', () => {
    const pts = seatPositions('row', 9, { curve: -40 });
    expect(pts[0].y).toBeGreaterThan(pts[4].y);
  });

  test('the bend is clamped, and its box grows with it', () => {
    expect(rowCurve({ curve: 999 })).toBe(ROW_CURVE.max);
    expect(rowCurve({ curve: 'x' })).toBe(0);
    expect(tableBody('row', 12, { curve: 80 }).height).toBeGreaterThan(tableBody('row', 12, null).height);
  });

  test('the middle seat sits behind the centre by rowMiddleOffset', () => {
    const style = { curve: 50 };
    const pts = seatPositions('row', 9, style);
    expect(pts[4].y).toBeCloseTo(rowMiddleOffset(9, style), 2);
    expect(rowMiddleOffset(9, null)).toBe(0);
  });

  test('row letters sit a pitch beyond each end, along the row', () => {
    const [a, b] = rowEnds(6, null);
    const pts = seatPositions('row', 6, null);
    expect(a.x).toBeCloseTo(pts[0].x - SEAT_PITCH, 3);
    expect(b.x).toBeCloseTo(pts[5].x + SEAT_PITCH, 3);
    const [c] = rowEnds(10, { curve: 60 });
    expect(dist(c, seatPositions('row', 10, { curve: 60 })[0])).toBeCloseTo(SEAT_PITCH, 2);
  });

  test('text never reads upside down', () => {
    expect(uprightTurn(0)).toBe(0);
    expect(uprightTurn(170)).toBe(-10);
    expect(uprightTurn(-100)).toBe(80);
    expect(uprightTurn(360 + 20)).toBe(20);
  });
});

describe('the settings are stored, cleaned, and survive a change of look', () => {
  test('a row keeps its curve; straight leaves no trace', () => {
    expect(cleanTableStyle({ curve: 42.4 })).toEqual({ curve: 42 });
    expect(cleanTableStyle({ curve: 0 })).toBeNull();
    expect(cleanTableStyle({ curve: 500 })).toEqual({ curve: 120 });
  });

  test('the look keeps square seats, numbers and row letters, and nothing else new', () => {
    expect(cleanLook({ seatShape: 'square', seatNumbers: true, rowLabels: true, seatShape2: 'x' }))
      .toEqual({ seatShape: 'square', seatNumbers: true, rowLabels: true });
    expect(cleanLook({ seatShape: 'triangle', seatNumbers: 'yes' })).toBeNull();
    expect(seatDisplay(null)).toEqual({ square: false, numbers: false, rowLabels: false });
  });

  test('another look, or Plain, keeps the seat display', () => {
    const current = { floor: '#ffffff', name: 'Mine', seatShape: 'square', seatNumbers: true };
    expect(withSeatDisplay({ floor: '#000000', name: 'Gala', seatNumbers: false }, current))
      .toEqual({ floor: '#000000', name: 'Gala', seatShape: 'square', seatNumbers: true });
    expect(withSeatDisplay(null, current)).toEqual({ seatShape: 'square', seatNumbers: true });
    expect(hasLookColours({ seatShape: 'square' })).toBe(false);
    expect(hasLookColours({ floor: '#ffffff' })).toBe(true);
  });
});

describe('the section builder draws theatre blocks', () => {
  const base = { name: 'Orch', rows: 4, seatsPerRow: 10, existing: new Set() };

  test('one curve for every row, in each row’s style', () => {
    const { tables } = buildSection({ ...base, origin: { x: 50, y: 50 }, curve: 30 });
    expect(tables.every((t) => t.style?.curve === 30)).toBe(true);
  });

  test('no curve, slant or alignment builds exactly what it always did', () => {
    const before = buildSection({ ...base, addPerRow: 2, origin: { x: 50, y: 50 } });
    const after = buildSection({ ...base, addPerRow: 2, origin: { x: 50, y: 50 }, curve: 0, slant: 0, align: 'centre' });
    expect(after.tables.map((t) => t.position)).toEqual(before.tables.map((t) => t.position));
    expect(after.tables.every((t) => !t.style)).toBe(true);
  });

  test('bent around the stage, every seat of a row is the same distance from it', () => {
    const focus = { x: 50, y: 10 };
    const { tables } = buildSection({
      ...base, rows: 3, seatsPerRow: 14, addPerRow: 2, layout: 'wedge', angle: 20,
      origin: { x: 50, y: 50 }, focus, curveAround: true,
    });
    const f = toWorld(focus, WORLD);
    for (const t of tables) {
      const p = toWorld(t.position, WORLD);
      const r = (p.rotation * Math.PI) / 180;
      const seats = seatPositions('row', t.seatCount, t.style).map((s) => ({
        x: p.x + s.x * Math.cos(r) - s.y * Math.sin(r),
        y: p.y + s.x * Math.sin(r) + s.y * Math.cos(r),
      }));
      const ds = seats.map((s) => dist(s, f));
      // The bend is a whole number of degrees, so within a unit or two.
      expect(Math.max(...ds) - Math.min(...ds)).toBeLessThan(3);
    }
  });

  test('a slant steps each row sideways; left alignment lines up the left ends', () => {
    const plain = buildSection({ ...base, origin: { x: 50, y: 50 } }).tables;
    const slanted = buildSection({ ...base, origin: { x: 50, y: 50 }, slant: 30 }).tables;
    expect(slanted[0].position.x).toBeCloseTo(plain[0].position.x, 3);
    expect(slanted[3].position.x).toBeGreaterThan(plain[3].position.x);

    const left = buildSection({ ...base, addPerRow: 2, origin: { x: 50, y: 50 }, align: 'left' }).tables;
    const leftEnd = (t) => toWorld(t.position, WORLD).x + seatPositions('row', t.seatCount)[0].x;
    for (const t of left) expect(leftEnd(t)).toBeCloseTo(leftEnd(left[0]), 1);
  });
});

describe('the drawing', () => {
  const row = { id: 'r1', label: 'Orchestra H', shape: 'row', seatCount: 4, position: { x: 50, y: 50, rotation: 0 } };
  const seats = [1, 2, 3, 4].map((n) => ({ id: `s${n}`, tableId: 'r1', number: String(n), available: true }));

  test('square seats and row letters on the buyer’s map', () => {
    const { container } = render(
      <SeatMapCanvas tables={[row]} seats={seats} look={{ seatShape: 'square', rowLabels: true }} />,
    );
    expect(container.querySelectorAll('rect.es-seat-dot')).toHaveLength(4);
    const letters = [...container.querySelectorAll('text')].filter((t) => t.textContent === 'H');
    expect(letters).toHaveLength(2);
  });

  test('round dots and no letters by default', () => {
    const { container } = render(<SeatMapCanvas tables={[row]} seats={seats} />);
    expect(container.querySelectorAll('circle.es-seat-dot')).toHaveLength(4);
    expect([...container.querySelectorAll('text')].some((t) => t.textContent === 'H')).toBe(false);
  });

  test('the editor writes numbers on seats once they are big enough on screen', () => {
    const at = (scale) => render(
      <svg>
        <EditableTable table={row} scale={scale} sold={0} world={WORLD} look={{ seatNumbers: true }} selected={false} showHandles={false} />
      </svg>,
    ).container;
    const numbersAt = (scale) => [...at(scale).querySelectorAll('text')].map((t) => t.textContent).filter((s) => /^\d+$/.test(s));
    expect(numbersAt(2)).toEqual(['1', '2', '3', '4']);
    expect(numbersAt(0.2)).toEqual([]);
    expect(showsNumbers(NUMBER_MIN_PX)).toBe(true);
    expect(showsNumbers(null)).toBe(false);
  });

  test('a row’s letter is its section row, else the last word of its name', () => {
    expect(rowLetterOf({ row: 'AA', label: 'X' })).toBe('AA');
    expect(rowLetterOf({ label: 'Orchestra H' })).toBe('H');
    expect(rowLetterOf({ label: 'B' })).toBe('B');
  });
});

describe('a curved line', () => {
  test('is a room element, drawn as an arc the width of its box', () => {
    expect(ZONES.curve).toBeTruthy();
    expect(ROOM_KINDS.has('curve')).toBe(true);
    expect(curvePath(200, 40)).toMatch(/^M-100 20A/);
    expect(curvePath(200, 40)).toMatch(/100 20$/);
    expect(curvePath(200, 0)).toBe('M-100 0H100');
  });

  test('renders as a stroked path, with no box behind it', () => {
    const zone = { id: 'c1', kind: 'curve', x: 50, y: 50, w: 200, h: 40, strokeStyle: 'dashed' };
    const { container } = render(<svg><ZoneShape zone={zone} world={WORLD} /></svg>);
    const path = container.querySelector('path[stroke-dasharray]');
    expect(path).toBeTruthy();
    expect(path.getAttribute('fill')).toBe('none');
  });

  test('is left out of the 3D room', () => {
    const zone = { id: 'c1', kind: 'curve', x: 50, y: 50, w: 200, h: 40 };
    expect(buildSceneModel({ tables: [], zones: [zone] }).zones).toEqual([]);
  });
});
