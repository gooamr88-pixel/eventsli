import { describe, test, expect } from 'vitest';
import { tableLabelPlan, LABEL_MIN_PX, quantise } from '../src/app/components/seating/tableLabels';
import { tableLabelSize, tableBody, normaliseShape } from '../src/app/components/seating/seatingGeometry';

/**
 * Owner, 2026-12-03: "Tables numbers not appear from far". A table's name is
 * held at a readable size on screen when the map is zoomed out, never piles
 * onto its neighbour's, and is drawn as before when it is big enough already.
 */
const table = (id, x, y, over = {}) => ({
  id, label: id, shape: 'round', seatCount: 8, position: { x, y, rotation: 0 }, ...over,
});
const world = { width: 1000, height: 1000 };
const natural = (() => {
  const t = table('T1', 0, 0);
  return tableLabelSize(normaliseShape(t.shape), tableBody(normaliseShape(t.shape), t.seatCount, null), null);
})();

describe('tableLabelPlan', () => {
  test('nothing changes until the map is measured', () => {
    expect(tableLabelPlan([table('T1', 50, 50)], world, null).size).toBe(0);
  });

  test('zoomed in, a name is its own size', () => {
    expect(tableLabelPlan([table('T1', 50, 50)], world, 2).size).toBe(0);
  });

  test('zoomed out, a name is held at the readable size on screen', () => {
    const px = 0.5; // a 14-unit name would be 7px
    const plan = tableLabelPlan([table('T1', 50, 50)], world, px);
    const entry = plan.get('T1');
    expect(entry.held).toBe(true);
    expect(entry.font * quantise(px)).toBeCloseTo(LABEL_MIN_PX, 5);
    expect(entry.font).toBeGreaterThan(natural);
  });

  test('two held names that would overlap: the first stays, the second is left off', () => {
    const plan = tableLabelPlan([table('T1', 50, 50), table('T2', 50.5, 50)], world, 0.5);
    expect(plan.get('T1').held).toBe(true);
    expect(plan.get('T2').hidden).toBe(true);
  });

  test('held names far apart are both shown', () => {
    const plan = tableLabelPlan([table('T1', 20, 50), table('T2', 80, 50)], world, 0.5);
    expect(plan.get('T1').held).toBe(true);
    expect(plan.get('T2').held).toBe(true);
  });

  test('a table that is a dot on screen carries no name', () => {
    expect(tableLabelPlan([table('T1', 50, 50)], world, 0.05).get('T1').hidden).toBe(true);
  });

  test('a row (no table body) is never given a name here', () => {
    expect(tableLabelPlan([table('R1', 50, 50, { shape: 'row' })], world, 0.5).size).toBe(0);
  });
});
