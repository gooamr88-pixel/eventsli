import { memo, useLayoutEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { Pressable, StyleSheet, View, type ViewStyle } from 'react-native';
import { GestureDetector, usePanGesture, usePinchGesture, useSimultaneousGestures, useTapGesture } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import Svg, { Circle, Ellipse, G, Path, Rect, Text as SvgText } from 'react-native-svg';
import { scheduleOnRN } from 'react-native-worklets';

import { money } from '@/lib/format';
import { Icon } from '@/ui/Icon';
import { Text } from '@/ui/Text';
import { colors, fonts, radius, shadow } from '@/ui/theme';

import { clampView, fitView, hitTest, keepView, OPEN_SEAT, SEAT_RADIUS, type Box, type MapModel, type MapSeat, type MapTable, type PlacedTable } from './model';
import { geometry, mapStyle } from './shared';
import { ZoneShape } from './ZoneShape';

/**
 * THE SEAT MAP — the organizer's own floor plan, on a phone.
 *
 * What the buyer sees is the room as it was drawn in the Venue Studio: the
 * stage and the bars where they are, every table in its shape and turn, every
 * seat where the website puts it (src/seating/model.ts imports the website's
 * geometry rather than copying it). Seats are coloured by ticket type when
 * there is more than one, as the website's legend reads.
 *
 * MOVING AROUND. Pan with one finger, pinch with two; + and − zoom about the
 * centre; ⤢ fits the whole room again, which is how it opens. While a gesture
 * runs the map is moved as a picture on the UI thread (smooth); when it ends,
 * the picture is redrawn crisp at the new zoom (a new viewBox) — an SVG
 * scaled as a bitmap is blurry at 4×, which is exactly when a buyer is
 * reading seat numbers.
 *
 * CHOOSING. A tap is converted to the room's own units and hit-tested against
 * the seats and the tables (`hitTest`): one gesture recogniser for the whole
 * map, not a touch handler on each of two thousand circles. The finger's reach
 * is ~20 pt on screen whatever the zoom, so a seat is as easy to hit fitted as
 * zoomed in. Seat numbers appear once seats are big enough to read them.
 */
type Props = {
  model: MapModel;
  currency: string;
  selectedSeatIds?: Set<string>;
  selectedTableId?: string | null;
  /** Ticket types picked out in the legend; the rest are dimmed, never disabled. */
  focusTiers?: Set<string> | null;
  hideTaken?: boolean;
  canPickTables?: boolean;
  /** OPEN SEATING (2026-11-29): tables booked by the place. A tap on one, or
   *  on any of its chairs, goes to `onTable`; it says how many are left. */
  placesTableIds?: Set<string> | null;
  /** Open tables the person has places at — drawn as chosen. */
  chosenTableIds?: Set<string> | null;
  onSeat?: (seat: MapSeat) => void;
  onTable?: (table: MapTable) => void;
  /** False for the event page's preview: no gestures, no controls. */
  interactive?: boolean;
  style?: ViewStyle;
};

const FINGER = 20; // points
const TAKEN = '#c4c4cc';

export function SeatMapView({
  model, currency, selectedSeatIds, selectedTableId = null, focusTiers = null, hideTaken = false,
  canPickTables = true, placesTableIds = null, chosenTableIds = null, onSeat, onTable, interactive = true, style,
}: Props) {
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [view, setView] = useState<Box | null>(null);
  const [fittedFor, setFittedFor] = useState({ size: '', bounds: '' });
  // Whether the person has moved the map since it was last fitted.
  const [moved, setMoved] = useState(false);

  // Open fitted, and follow the box when it changes size (rotation, split
  // view, the selection bar growing under it). Adjusted during render, React's
  // pattern for state that follows a prop — no extra frame of a wrong view.
  //
  // THE MAP MOVES ONLY WHEN THE PERSON MOVES IT (owner, 2026-11-19). Until
  // they have, a new size is fitted afresh; after they have zoomed in on
  // their row, a new size keeps their zoom and their centre — it never jumps
  // back out to the whole room. A different map (new bounds) is fitted.
  const sizeKey = `${Math.round(size.w)}x${Math.round(size.h)}`;
  const boundsKey = `${model.bounds.x},${model.bounds.y},${model.bounds.width},${model.bounds.height}`;
  if (size.w > 0 && (sizeKey !== fittedFor.size || boundsKey !== fittedFor.bounds)) {
    const before = Number(fittedFor.size.split('x')[0]) || 0;
    setFittedFor({ size: sizeKey, bounds: boundsKey });
    if (moved && view && before > 0 && boundsKey === fittedFor.bounds) {
      setView(keepView(view, before, size.w, size.h, model.bounds));
    } else {
      setView(fitView(model.bounds, size.w, size.h));
      if (moved) setMoved(false);
    }
  }

  // ── the live gesture, as a transform on the UI thread ──
  const tx = useSharedValue(0);
  const ty = useSharedValue(0);
  const sc = useSharedValue(1);
  const active = useSharedValue(0);
  const minS = useSharedValue(0.5);
  const maxS = useSharedValue(4);
  const cx = useSharedValue(0);
  const cy = useSharedValue(0);
  const resetPending = useRef(false);
  // The gesture callbacks are handed to the native recogniser and may outlive
  // a render: they read the view, the size and the handlers through refs, so a
  // pinch that ends after a re-render still lands on the current view.
  const live = useRef({ view, size, onSeat, onTable, canPickTables, placesTableIds });
  useLayoutEffect(() => { live.current = { view, size, onSeat, onTable, canPickTables, placesTableIds }; });

  // How far the zoom can go from here, so a pinch stops where clampView would.
  useLayoutEffect(() => {
    if (!view || !size.w) return;
    const fit = fitView(model.bounds, size.w, size.h);
    const minW = Math.min(fit.width, SEAT_RADIUS * 2 * 9);
    minS.value = view.width / (fit.width * 1.25);
    maxS.value = view.width / minW;
    cx.value = size.w / 2;
    cy.value = size.h / 2;
    if (resetPending.current) {
      resetPending.current = false;
      tx.value = 0;
      ty.value = 0;
      sc.value = 1;
    }
  }, [view, size, model.bounds, minS, maxS, cx, cy, tx, ty, sc]);

  /** The gesture ended: redraw at the new view, then drop the transform. */
  const commit = (s: number, x: number, y: number) => {
    const { view, size } = live.current;
    if (!view || !size.w || (s === 1 && x === 0 && y === 0)) return;
    const k = view.width / size.w; // world units per point
    const halfW = size.w / 2;
    const halfH = size.h / 2;
    // The content point now at the screen's top-left corner.
    const qx = (-halfW - x) / s + halfW;
    const qy = (-halfH - y) / s + halfH;
    resetPending.current = true;
    setMoved(true);
    setView(clampView({ x: view.x + qx * k, y: view.y + qy * k, width: view.width / s, height: view.height / s }, model.bounds, size.w / size.h));
  };

  const handleTap = (px: number, py: number) => {
    const { view, size, onSeat, onTable, canPickTables, placesTableIds } = live.current;
    if (!view || !size.w) return;
    const k = view.width / size.w;
    const hit = hitTest(model, view.x + px * k, view.y + py * k, FINGER * k);
    if (!hit) return;
    if (hit.kind === 'seat') {
      // A chair at an open table opens the table: no seat there is chosen.
      const open = placesTableIds?.has(hit.placed.tableId) ? model.tables.find((t) => t.table.id === hit.placed.tableId) : null;
      if (open) onTable?.(open.table);
      else if (hit.placed.seat) onSeat?.(hit.placed.seat);
    } else if (canPickTables || placesTableIds?.has(hit.table.table.id)) {
      onTable?.(hit.table.table);
    }
  };

  // Shared values are read and written with get()/set() here — the form the
  // React Compiler accepts inside callbacks (Reanimated 4).
  const pan = usePanGesture({
    enabled: interactive,
    maxPointers: 2,
    onBegin: () => { 'worklet'; active.set(active.get() + 1); },
    onUpdate: (e) => { 'worklet'; tx.set(tx.get() + e.changeX); ty.set(ty.get() + e.changeY); },
    onFinalize: () => {
      'worklet';
      active.set(Math.max(0, active.get() - 1));
      if (active.get() === 0) scheduleOnRN(commit, sc.get(), tx.get(), ty.get());
    },
  });
  const pinch = usePinchGesture({
    enabled: interactive,
    onBegin: () => { 'worklet'; active.set(active.get() + 1); },
    onUpdate: (e) => {
      'worklet';
      const s = sc.get();
      const next = Math.min(maxS.get(), Math.max(minS.get(), s * e.scaleChange));
      const k = next / s;
      // Keep the point between the fingers where it is.
      tx.set(e.focalX - cx.get() - (e.focalX - cx.get() - tx.get()) * k);
      ty.set(e.focalY - cy.get() - (e.focalY - cy.get() - ty.get()) * k);
      sc.set(next);
    },
    onFinalize: () => {
      'worklet';
      active.set(Math.max(0, active.get() - 1));
      if (active.get() === 0) scheduleOnRN(commit, sc.get(), tx.get(), ty.get());
    },
  });
  const tap = useTapGesture({
    enabled: interactive,
    maxDistance: 12,
    onActivate: (e) => { 'worklet'; scheduleOnRN(handleTap, e.x, e.y); },
  });
  const gesture = useSimultaneousGestures(pan, pinch, tap);

  const moving = useAnimatedStyle(() => ({
    transform: [{ translateX: tx.value }, { translateY: ty.value }, { scale: sc.value }],
  }));

  /** + and −: an animated zoom about the centre, then the crisp redraw. */
  const zoomBy = (f: number) => {
    const target = Math.min(maxS.get(), Math.max(minS.get(), f));
    sc.set(withTiming(target, { duration: 220 }, (done) => {
      'worklet';
      if (done) scheduleOnRN(commit, target, 0, 0);
    }));
  };
  const fitAll = () => {
    if (!size.w) return;
    setMoved(false);
    setView(fitView(model.bounds, size.w, size.h));
  };

  // ── the drawing ──
  // White, as the mockup's map sits on the page; an organizer's own floor colour wins.
  const floor = model.look?.floor || '#ffffff';
  const scenery = useMemo(() => (
    <>
      {model.plates.map((p) => (
        <Path key={p.key} d={p.d} fill={p.color} fillOpacity={0.12} stroke={p.color} strokeOpacity={0.35} strokeWidth={2} strokeLinejoin="round" />
      ))}
      {model.zones.map((z) => <ZoneShape key={z.id} zone={z} world={model.world} floor={floor} />)}
    </>
  ), [model, floor]);

  // Each table is its own memoised element, so choosing one table redraws
  // that table, not the room.
  const tables = useMemo(() => model.tables.map((t) => (
    <TableBody key={t.table.id} t={t} selected={selectedTableId === t.table.id || Boolean(chosenTableIds?.has(t.table.id))}
      bookable={(canPickTables && t.table.canBookWhole) || Boolean(placesTableIds?.has(t.table.id))} />
  )), [model, selectedTableId, canPickTables, placesTableIds, chosenTableIds]);

  /*
   * THE SEATS, AS A FEW PATHS — NOT ONE CIRCLE EACH.
   *
   * react-native-svg makes every element a native view. A stadium drawn as a
   * <Circle> per seat was thousands of views, every one of them re-rendered
   * on each tap — the map the owner called "very slow" (2026-11-24). Here all
   * seats that look alike (same colour, same opacity) are ONE path of
   * circles, so a whole room is a handful of elements. The chosen seats are a
   * separate small layer on top, so a tap redraws only that layer.
   */
  // A row's seats take the row's colour; every chair at a table is black, and
  // a taken one faded rather than recoloured (THE MAP'S COLOUR RULES).
  const seatPaint = useMemo(() => new Map(model.tables.map((t) => [t.table.id, t.paint.seat || t.paint.tint || null])), [model]);
  // A seat with a ticket type of its own (2026-11-28) shows that type's colour.
  const tableTier = useMemo(() => new Map(model.tables.map((t) => [t.table.id, t.table.tierId ?? null])), [model]);
  // Square seats (the organizer's map look, 2026-11-28).
  const square = model.look?.seatShape === 'square';
  // AN OPEN TABLE IS A PLAIN TABLE (owner, 2026-12-02): no chairs drawn round
  // it and no words on it. Its chairs still take a tap, which opens the table.
  const openTables = useMemo(() => new Set(model.tables
    .filter((t) => t.table.placesOpen === true && t.body.kind !== 'none').map((t) => t.table.id)), [model]);
  const seatLayer = useMemo(() => {
    const groups = new Map<string, string[]>();
    // SOLD IS NOT UNAVAILABLE (owner, 2026-12-03): a seat the organizer took
    // off sale is an empty outline with a cross, where a sold one is faded.
    const offRing: string[] = [];
    const offCross: string[] = [];
    for (const p of model.seats) {
      if (openTables.has(p.tableId)) continue;
      const s = p.seat;
      const open = Boolean(s?.available);
      if (!open && s && mapStyle.seatLook(s) === 'unavailable') {
        offRing.push(seatPath(p, square));
        offCross.push(crossPath(p.x, p.y, p.r * 0.5));
        continue;
      }
      const ownType = model.byTier && s?.tierId && s.tierId !== (tableTier.get(p.tableId) ?? null) ? model.palette.get(s.tierId) : null;
      const fill = p.atTable ? mapStyle.CHAIR
        : !open ? TAKEN
          : ownType || seatPaint.get(p.tableId) || (model.byTier && s?.tierId ? model.palette.get(s.tierId) : null) || model.look?.seat || OPEN_SEAT;
      const dim = focusTiers && s ? !focusTiers.has(s.tierId ?? '') : false;
      const opacity = !open ? (hideTaken ? 0.1 : p.atTable ? mapStyle.CHAIR_FADED_OPACITY : 0.55) : dim ? 0.22 : 1;
      const key = `${fill}|${opacity}`;
      const list = groups.get(key);
      const d = seatPath(p, square);
      if (list) list.push(d); else groups.set(key, [d]);
    }
    const layer = [...groups.entries()].map(([key, parts]) => {
      const [fill, opacity] = key.split('|');
      return <Path key={key} d={parts.join('')} fill={fill} fillOpacity={Number(opacity)} />;
    });
    if (offRing.length) {
      const off = hideTaken ? 0.12 : 0.9;
      layer.push(
        <Path key="off" d={offRing.join('') + offCross.join('')} fill="none" stroke={mapStyle.UNAVAILABLE_INK}
          strokeWidth={1.5} strokeLinecap="round" strokeOpacity={off} />,
      );
    }
    return layer;
  }, [model, seatPaint, tableTier, focusTiers, hideTaken, square, openTables]);

  const chosenLayer = useMemo(() => {
    const ring: string[] = [];
    const dot: string[] = [];
    // A chosen chair at a table stays black with a coral ring (THE MAP'S
    // COLOUR RULES); a chosen seat in a row is filled coral as before.
    const chair: string[] = [];
    for (const p of model.seats) {
      if (openTables.has(p.tableId)) continue;
      const chosen = (selectedTableId !== null && p.tableId === selectedTableId) || Boolean(p.seat && selectedSeatIds?.has(p.seat.id));
      if (!chosen) continue;
      ring.push(circlePath(p.x, p.y, p.r * 1.6));
      (p.atTable ? chair : dot).push(seatPath(p, square));
    }
    if (!dot.length && !chair.length) return null;
    return (
      <>
        <Path d={ring.join('')} fill="none" stroke={colors.accent} strokeWidth={1.6} strokeOpacity={0.35} />
        {dot.length ? <Path d={dot.join('')} fill={colors.accent} stroke="#ffffff" strokeWidth={2} /> : null}
        {chair.length ? <Path d={chair.join('')} fill={mapStyle.CHAIR} stroke={colors.accent} strokeWidth={3} /> : null}
      </>
    );
  }, [model, selectedSeatIds, selectedTableId, square, openTables]);

  const pxPerUnit = view && size.w ? size.w / view.width : 0;
  const inView = (x: number, y: number, pad: number) => Boolean(view)
    && x > view!.x - pad && x < view!.x + view!.width + pad && y > view!.y - pad && y < view!.y + view!.height + pad;

  // Table and row names, only once they are big enough to read (8 pt) and
  // only those on screen: fitted, a stadium's hundreds of row labels are
  // unreadable specks that cost more to lay out than everything else.
  const labels = useMemo(() => {
    if (!view) return null;
    /*
     * TABLE NUMBERS FROM FAR (owner, 2026-12-03: "Tables numbers not appear
     * from far"). A name that would be drawn under LABEL_MIN_PT on screen is
     * held at that size instead, on a white pill so it reads over chairs and
     * colours. Held names never pile up: one that would overlap a name
     * already placed is left off, and a table too small to see carries none.
     */
    const placed: Box[] = [];
    const names: ReactElement[] = [];
    for (const t of model.tables) {
      if (t.body.kind === 'none' || !inView(t.x, t.y, 60)) continue;
      const k = quantise(t.scale * pxPerUnit); // screen points per table unit
      if (Math.min(t.body.width, t.body.height) * k < LABEL_MIN_TABLE_PT) continue;
      const held = t.labelSize * k < LABEL_MIN_PT;
      const font = held ? LABEL_MIN_PT / k : t.labelSize;
      if (held) {
        const w = pillWidth(t.table.label, font) * k;
        const h = font * 1.5 * k;
        const box = { x: (t.x - view.x) * pxPerUnit - w / 2, y: (t.y - view.y) * pxPerUnit - h / 2, width: w, height: h };
        if (placed.some((b) => overlaps(b, box))) continue;
        placed.push(box);
      }
      names.push(
        <TableLabel key={`${t.table.id}-l`} t={t} bookable={canPickTables && t.table.canBookWhole} places={Boolean(placesTableIds?.has(t.table.id))} currency={currency}
          font={font} held={held} />,
      );
    }
    // Each row's letter at both ends (the map look's "Row letters",
    // 2026-11-28), by the same rule: readable, and on screen.
    const letters = model.look?.rowLabels
      ? model.tables
        .filter((t) => t.body.kind === 'none' && 11 * t.scale * pxPerUnit >= 8 && inView(t.x, t.y, t.body.width * t.scale))
        .map((t) => <RowLetters key={`${t.table.id}-r`} t={t} ink={model.look?.label || '#111018'} />)
      : [];
    return [...names, ...letters];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model, view, pxPerUnit, canPickTables, placesTableIds, currency]);

  // Seat numbers, once a seat is drawn at least ~18 pt across, only for the
  // seats on screen, and never more than a few hundred at once.
  const numbers = useMemo(() => {
    if (!view || SEAT_RADIUS * pxPerUnit < 9) return null;
    const pad = SEAT_RADIUS * 2;
    // A crossed (unavailable) seat shows its cross, not its number.
    const visible = model.seats.filter((p) => p.number !== '' && !openTables.has(p.tableId) && inView(p.x, p.y, pad)
      && !(p.seat && !p.seat.available && mapStyle.seatLook(p.seat) === 'unavailable'));
    if (visible.length > 400) return null;
    return visible
      .map((p, i) => {
        const chosen = (selectedTableId !== null && p.tableId === selectedTableId) || Boolean(p.seat && selectedSeatIds?.has(p.seat.id));
        return (
          <SvgText key={`${p.seat?.id ?? i}-n`} x={p.x} y={p.y + p.r * 0.36} fontSize={p.r * 0.95} fontFamily={fonts.bold}
            textAnchor="middle" fill={chosen || p.seat?.available ? '#ffffff' : '#6b6b75'}>
            {p.number}
          </SvgText>
        );
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model, view, pxPerUnit, selectedSeatIds, selectedTableId, openTables]);

  return (
    <View
      style={[styles.box, { backgroundColor: floor }, style]}
      onLayout={(e) => setSize({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}
      pointerEvents={interactive ? 'auto' : 'none'}
      accessibilityLabel={interactive ? 'Seat map. Pinch to zoom, tap a seat to choose it.' : 'Seat map preview'}
    >
      {view && size.w ? (
        <GestureDetector gesture={gesture}>
          <View style={StyleSheet.absoluteFill} collapsable={false}>
            <Animated.View style={[StyleSheet.absoluteFill, moving]}>
              <Svg width={size.w} height={size.h} viewBox={`${view.x} ${view.y} ${view.width} ${view.height}`}>
                {scenery}
                {tables}
                {seatLayer}
                {chosenLayer}
                {labels}
                {numbers}
              </Svg>
            </Animated.View>
          </View>
        </GestureDetector>
      ) : null}

      {interactive ? (
        // The mockup's zoom: + over − in a small white card at the right,
        // and a "whole map" button above it once the person has zoomed in.
        <View style={styles.controls}>
          {moved ? (
            <Pressable accessibilityRole="button" accessibilityLabel="Show the whole map" onPress={fitAll} style={[styles.fit, shadow.raised]} hitSlop={6}>
              <Icon name="locate" size={18} />
            </Pressable>
          ) : null}
          <View style={[styles.zoom, shadow.raised]}>
            <Pressable accessibilityRole="button" accessibilityLabel="Zoom in" onPress={() => zoomBy(1.6)} hitSlop={6} style={styles.ctl}>
              <Icon name="plus" size={20} strokeWidth={2.2} />
            </Pressable>
            <View style={styles.zoomRule} />
            <Pressable accessibilityRole="button" accessibilityLabel="Zoom out" onPress={() => zoomBy(1 / 1.6)} hitSlop={6} style={styles.ctl}>
              <Icon name="minus" size={20} strokeWidth={2.2} />
            </Pressable>
          </View>
        </View>
      ) : null}
    </View>
  );
}

/** A circle as path commands, one decimal — many of them make one <Path>. */
/**
 * SOLD IS NOT UNAVAILABLE (owner, 2026-12-03): the key to the two ways the
 * map draws a seat nobody can choose, as the map draws them. Each line only
 * when the map has such a seat, so an event with neither shows no key.
 */
export function SeatStateKey({ seats }: { seats: { available: boolean; reason?: string }[] }) {
  let sold = false;
  let off = false;
  for (const s of seats) {
    if (s.available) continue;
    const look = mapStyle.seatLook(s);
    if (look === 'sold') sold = true;
    else if (look === 'unavailable') off = true;
    if (sold && off) break;
  }
  if (!sold && !off) return null;
  return (
    <View style={styles.key} accessibilityRole="text" accessibilityLabel={[sold && 'Faded seats are sold', off && 'crossed seats are unavailable'].filter(Boolean).join(', ')}>
      {sold ? (
        <View style={styles.keyItem}>
          <Svg width={14} height={14} viewBox="-7 -7 14 14" accessible={false}>
            <Circle r={6} fill={mapStyle.CHAIR} fillOpacity={mapStyle.CHAIR_FADED_OPACITY} />
          </Svg>
          <Text variant="small" color={colors.muted}>Sold</Text>
        </View>
      ) : null}
      {off ? (
        <View style={styles.keyItem}>
          <Svg width={14} height={14} viewBox="-7 -7 14 14" accessible={false}>
            <Path d={circlePath(0, 0, 5.75) + crossPath(0, 0, 3)} fill="none" stroke={mapStyle.UNAVAILABLE_INK} strokeWidth={1.5} strokeLinecap="round" />
          </Svg>
          <Text variant="small" color={colors.muted}>Unavailable</Text>
        </View>
      ) : null}
    </View>
  );
}

/** A small X centred on (x, y), arms reaching `r` from the centre. */
function crossPath(x: number, y: number, r: number): string {
  const f = (n: number) => Math.round(n * 10) / 10;
  return `M${f(x - r)} ${f(y - r)}L${f(x + r)} ${f(y + r)}M${f(x + r)} ${f(y - r)}L${f(x - r)} ${f(y + r)}`;
}

function circlePath(x: number, y: number, r: number): string {
  const f = (n: number) => Math.round(n * 10) / 10;
  return `M${f(x - r)} ${f(y)}a${f(r)} ${f(r)} 0 1 0 ${f(2 * r)} 0a${f(r)} ${f(r)} 0 1 0 ${f(-2 * r)} 0Z`;
}

/**
 * A square seat as path commands, turned with its row (the map look's
 * "Square" seats, 2026-11-28, as the website's SeatGlyph draws them: a side
 * a little under the dot's diameter).
 */
function squarePath(x: number, y: number, r: number, angle: number): string {
  const f = (n: number) => Math.round(n * 10) / 10;
  const half = r * 0.92;
  const a = (angle * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const corner = (dx: number, dy: number) => `${f(x + dx * c - dy * s)} ${f(y + dx * s + dy * c)}`;
  return `M${corner(-half, -half)}L${corner(half, -half)}L${corner(half, half)}L${corner(-half, half)}Z`;
}

/** A seat's shape as path commands: a dot, or a square when the look says so. */
function seatPath(p: { x: number; y: number; r: number; angle: number }, square: boolean): string {
  return square ? squarePath(p.x, p.y, p.r, p.angle) : circlePath(p.x, p.y, p.r);
}

/** A row's letter: its section row, else the last word of its name ("Orchestra H" → "H"). */
function rowLetterOf(table: MapTable): string {
  const own = String((table as { row?: string | null }).row ?? '').trim();
  if (own) return own.slice(0, 4);
  const words = String(table.label ?? '').trim().split(/\s+/);
  return (words[words.length - 1] || '').slice(0, 4);
}

const TableBody = memo(function TableBody({ t, selected, bookable }: { t: PlacedTable; selected: boolean; bookable: boolean }) {
  const { body, paint } = t;
  if (body.kind === 'none') return null;
  const fill = selected ? colors.coral50 : paint.fill || '#ffffff';
  const stroke = selected ? colors.accent : paint.stroke || (bookable ? colors.coral300 : '#b8b8c0');
  const strokeWidth = selected ? 3 : paint.strokeWidth ?? (bookable ? 1.8 : 1.4);
  const common = { fill, stroke, strokeWidth, strokeDasharray: bookable && !selected ? '5 3' : undefined };
  return (
    <G transform={`translate(${t.x} ${t.y}) rotate(${t.rotation}) scale(${t.scale})`}>
      {body.kind === 'ellipse' ? <Ellipse rx={body.width / 2} ry={body.height / 2} {...common} />
        : body.kind === 'path' && body.d ? <Path d={body.d} {...common} />
          : <Rect x={-body.width / 2} y={-body.height / 2} width={body.width} height={body.height} rx={body.rx || 0} {...common} />}
    </G>
  );
});

/** The table's name, upright however the table is turned, and its whole-table price when it can be booked whole. */
/** The smallest a table's name is drawn on screen, in points. */
const LABEL_MIN_PT = 11;
/** A table drawn smaller than this on screen carries no name at all. */
const LABEL_MIN_TABLE_PT = 12;

/** Points per unit, in steps of about 9%, so a held name is not redrawn on every frame of a zoom. */
function quantise(k: number): number {
  if (!(k > 0)) return k;
  return 2 ** (Math.round(Math.log2(k) * 8) / 8);
}

/** The width of a name's pill, in the table's own units (Inter bold, about 0.62 em a character). */
function pillWidth(label: string, font: number): number {
  return String(label).length * 0.62 * font + font * 0.9;
}

function overlaps(a: Box, b: Box): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

const TableLabel = memo(function TableLabel({ t, bookable, places = false, currency, font, held = false }: {
  t: PlacedTable; bookable: boolean; places?: boolean; currency: string; font?: number; held?: boolean;
}) {
  const { body } = t;
  if (body.kind === 'none') return null;
  const size = font ?? t.labelSize;
  // A held name is the whole label: no price line under it, too small to read.
  const roomy = !held && body.width >= 44 && body.height >= 36;
  const left = t.table.placesLeft;
  const price = t.table.locked && roomy ? 'Private'
    // Places at a table: how many are left, not a price (2026-11-29). An open
    // table says nothing but its name (owner, 2026-12-02).
    : places && !t.table.placesOpen && roomy && typeof left === 'number' ? (left > 0 ? `${left} left` : 'Full')
      : bookable && t.table.priceCents !== null && roomy
        ? (t.table.priceCents === 0 ? 'Free' : money(t.table.priceCents, currency)) : null;
  const ink = t.paint.label || '#111018';
  return (
    <G transform={`translate(${t.x} ${t.y}) rotate(${t.rotation}) scale(${t.scale})`}>
      <G transform={`translate(0 ${body.labelY || 0}) rotate(${-t.rotation})`}>
        {held ? (
          <Rect x={-pillWidth(t.table.label, size) / 2} y={-size * 0.75} width={pillWidth(t.table.label, size)} height={size * 1.5}
            rx={size * 0.75} fill="#ffffff" fillOpacity={0.94} stroke="#111018" strokeOpacity={0.14} strokeWidth={size * 0.06} />
        ) : null}
        <SvgText y={held ? size * 0.36 : price ? -1 : 4} textAnchor="middle" fontSize={size} fontFamily={fonts.bold} fill={held ? '#111018' : ink}>{t.table.label}</SvgText>
        {price ? <SvgText y={12} textAnchor="middle" fontSize={9} fontFamily={fonts.bold} fill={colors.accent}>{price}</SvgText> : null}
      </G>
    </G>
  );
});

/** A row's letter beyond its first and last seat, leaning with the row but never upside down. */
const RowLetters = memo(function RowLetters({ t, ink }: { t: PlacedTable; ink: string }) {
  const letter = rowLetterOf(t.table);
  if (!letter) return null;
  return (
    <G transform={`translate(${t.x} ${t.y}) rotate(${t.rotation}) scale(${t.scale})`}>
      {geometry.rowEnds(t.table.seatCount, t.table.style).map((p, i) => {
        const turn = geometry.uprightTurn(t.rotation + p.angle) - t.rotation;
        return (
          <SvgText
            key={i === 0 ? 'start' : 'end'}
            transform={`translate(${p.x} ${p.y}) rotate(${turn})`}
            y={4} textAnchor="middle" fontSize={letter.length > 2 ? 9 : 11} fontFamily={fonts.bold} fill={ink}
          >
            {letter}
          </SvgText>
        );
      })}
    </G>
  );
});

const styles = StyleSheet.create({
  box: { overflow: 'hidden', borderRadius: radius.lg },
  key: { flexDirection: 'row', justifyContent: 'center', gap: 20, paddingBottom: 8 },
  keyItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  controls: { position: 'absolute', right: 10, bottom: 10, alignItems: 'center', gap: 8 },
  zoom: { backgroundColor: colors.surface, borderRadius: 12, overflow: 'hidden' },
  zoomRule: { height: 1, marginHorizontal: 8, backgroundColor: colors.border },
  ctl: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center' },
  fit: { width: 42, height: 42, borderRadius: 12, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
});
