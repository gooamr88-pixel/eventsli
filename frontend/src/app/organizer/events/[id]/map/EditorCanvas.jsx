'use client';

import { useMemo } from 'react';
import {
  tableReach, toWorld, toPercent, worldOf, screenScale,
} from '../../../../components/seating/seatingGeometry';
import { paintOrder, zoneBox } from '../../../../components/seating/venueZones';
import ZoneShape from '../../../../components/seating/ZoneShape';
import BoothShape, { BoothDefs } from '../../../../components/seating/BoothShape';
import { boothColor } from '../../../../components/seating/boothZones';
import EditableTable from './EditableTable';
import MapGestureHint from '../../../../components/seating/MapGestureHint';
import { tableTint, tierPalette } from '../../../../components/venue/venueModel';
import SelectionHandles from './SelectionHandles';
import { SNAP_WORLD } from './useCanvasInteraction';
import { keyOf } from './useMapDraft';

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * The organizer's canvas.
 *
 * Every position, shape and seat placement comes from `seatingGeometry.js` —
 * the same module the buyer's `SeatMapCanvas` uses, and the same module its
 * zone counterpart `venueZones.js` is paired with. That is the whole point of
 * the contract test: a table dragged here has to land in exactly the same place
 * over there, and the only way to guarantee that is for neither view to own the
 * arithmetic.
 *
 * ONE DELIBERATE DIFFERENCE from the buyer's canvas: the viewport is framed to
 * the whole WORLD rather than to the content. Two reasons, and the second is a
 * bug avoided —
 *
 *   1. An organizer is laying out a room, so they need the empty floor as much
 *      as the tables. Framing the content would hide the space they are
 *      arranging things into.
 *   2. `usePanZoom` re-frames whenever `bounds` changes identity. Content
 *      bounds are recomputed from table positions, so on a content-framed
 *      editor the view would snap back on EVERY FRAME of a drag.
 *
 * THIS COMPONENT DRAWS AND NOTHING ELSE. The viewport lives in `usePanZoom` and
 * the gestures in `useCanvasInteraction`, both owned by `MapEditor` — because
 * the toolbar needs the zoom controls and the keyboard needs the gestures, and
 * a canvas that owned them would have to publish them back upward through a ref.
 * ─────────────────────────────────────────────────────────────────────────────
 */
/** The sheet the editor opens on before a map has loaded: the whole world. */
export function editorBounds(world) {
  return { x: 0, y: 0, width: world.width, height: world.height };
}
export const EDITOR_BOUNDS = Object.freeze(editorBounds(worldOf(null)));

/** How far outside the viewport an element is still drawn. Generous on purpose:
 *  the cost of a few extra tables is nothing, and the cost of getting it wrong
 *  is an element popping into existence at the edge as you pan onto it. */
const CULL_MARGIN = 120;

export default function EditorCanvas({
  tables, zones, categories, soldByTable,
  // Ticket types, so tables show the colour buyers will see them in.
  tiers = null,
  // Table key → true for a table marked Unavailable (sold or reserved
  // outside Eventsli), drawn faded with the word on it.
  unavailableByTable = null,
  selection, panzoom, interaction,
  tool, spacePan, snapToGrid,
  onNudge,
  // The venue's size (draft.world): every percentage below resolves against it.
  world = worldOf(null),
  // The Layers card (LayersCard.jsx): what is drawn, never what exists.
  layers = { zones: true, labels: true, booths: true },
  // Vendor booths on this map (boothZones.js): each one's status and the
  // booth types, so a booth shows its colour and who holds it.
  boothInfo = null,
  // The map's look (mapStyle.js): floor, walls, tables and labels.
  look = null,
  // Draw-wall mode (useWallTool): its pointer handler and the wall in progress.
  wallTool = null,
  // What an empty map shows in place of the one-line hint (MapStarter.jsx).
  emptyState = null,
  className = '',
}) {
  const { svgRef, view, handlers } = panzoom;
  const scale = screenScale(view);

  // Each table's assigned colour — its category's, else its ticket type's —
  // by the rule the buyer's map uses (mapStyle.js, THE MAP'S COLOUR RULES).
  const tintOf = useMemo(
    () => tableTint({ tiers: tiers || [], tables, categories: categories || [], look }),
    [tiers, tables, categories, look],
  );
  // Each ticket type's colour, for seats with a type of their own (2026-11-28).
  const palette = useMemo(() => tierPalette(tiers || [], [], look), [tiers, look]);

  /**
   * Only what is on screen, plus a margin.
   *
   * A 400-table room is four thousand seat circles; drawing the ones nobody can
   * see costs a frame budget the drag needs. Recomputed per view change rather
   * than per frame of a drag — `view` only changes when the map is actually
   * panned or zoomed, which is not what a table drag does.
   */
  const visible = useMemo(() => {
    const left = view.x - CULL_MARGIN;
    const right = view.x + view.width + CULL_MARGIN;
    const top = view.y - CULL_MARGIN;
    const bottom = view.y + view.height + CULL_MARGIN;

    return {
      tables: tables.filter((t) => {
        const { x, y } = toWorld(t.position, world);
        const reach = tableReach(t);
        return x + reach >= left && x - reach <= right && y + reach >= top && y - reach <= bottom;
      }),
      zones: paintOrder(zones.filter((z) => z.kind !== 'booth')).filter(onScreen),
      booths: zones.filter((z) => z.kind === 'booth').filter(onScreen),
    };
    function onScreen(z) {
      const b = zoneBox(z, world);
      return b.right >= left && b.x <= right && b.bottom >= top && b.y <= bottom;
    }
  }, [tables, zones, view, world]);

  const soleZone = selection.selection.zones.size === 1 && selection.selection.tables.size === 0
    ? [...selection.selection.zones][0] : null;
  const soleTable = selection.selection.tables.size === 1 && selection.selection.zones.size === 0
    ? [...selection.selection.tables][0] : null;

  const cursor = tool === 'hand' || spacePan ? 'grab' : tool === 'wall' ? 'cell' : 'crosshair';

  return (
    <div
      className={`relative ${className}`}
      data-hide-zones={layers.zones ? undefined : 'true'}
      data-hide-labels={layers.labels ? undefined : 'true'}
      data-hide-booths={layers.booths === false ? 'true' : undefined}
      // Pressing the map hands the keyboard back to it. The inspector keeps
      // bare keys for its own controls (useEditorKeys), and the SVG takes no
      // focus of its own, so after clicking "Rotate" and then a table, Delete
      // would otherwise go to the Rotate button.
      onPointerDownCapture={() => {
        const el = document.activeElement;
        if (el instanceof HTMLElement && el.closest('.es-mapeditor__panel, .es-mapeditor__tools, .es-insp')) el.blur();
      }}
    >
      <svg
        ref={svgRef}
        viewBox={`${view.x} ${view.y} ${view.width} ${view.height}`}
        className="block h-full w-full select-none rounded-(--es-radius-lg) border border-border-base bg-bg-sunken"
        style={{ touchAction: panzoom.touchAction, cursor }}
        role="application"
        aria-label="Event map editor"
        {...handlers}
        onPointerDown={(e) => {
          // Drawing a wall takes the press before anything else.
          if (wallTool?.onPointerDown(e)) return;
          // The marquee gets first refusal. When it takes the gesture the pan
          // must not also start — otherwise the box is drawn while the map
          // slides underneath it and the two disagree about what was swept.
          if (interaction.onBackgroundPointerDown(e)) return;
          handlers.onPointerDown(e);
        }}
        // Right-drag pans, so the menu that would otherwise open on release has
        // to be suppressed — without this the pan works and ends with a context
        // menu over the map every time.
        onContextMenu={(e) => e.preventDefault()}
        onPointerMove={(e) => { wallTool?.onPointerMove(e); handlers.onPointerMove?.(e); }}
        // A double-click finishes a wall being drawn — and does nothing else.
        // It used to drop a new table wherever the floor was double-clicked
        // (removed 2026-11-21, the owner: "very terrible"): a quick second
        // click while selecting or panning put stray tables on the map.
        // Tables now come only from Add to layout, the Add menu or the
        // starter card — always on purpose.
        onDoubleClick={() => { if (wallTool?.active) wallTool.finish(); }}
      >
        <BoothDefs />
        <defs>
          {/* The alignment grid, and it appears only while Snap is on. A grid
              drawn all the time is decoration that competes with the layout;
              drawn only when it is live, it is feedback — it says what the next
              drag will lock to. */}
          <pattern id="es-map-grid" width={SNAP_WORLD} height={SNAP_WORLD} patternUnits="userSpaceOnUse">
            <circle cx={0} cy={0} r={1} fill="var(--es-border-strong)" opacity={0.55} />
          </pattern>
          {/* The work surface around the room: a fine dot field, sized so a
              dot stays about one pixel whatever the zoom. */}
          <pattern id="es-map-surface" width={24} height={24} patternUnits="userSpaceOnUse">
            <circle cx={1} cy={1} r={Math.min(1.6, 1 / scale)} fill="var(--es-border-strong)" opacity={0.6} />
          </pattern>
          <filter id="es-map-room-shadow" x="-6%" y="-6%" width="112%" height="116%">
            <feDropShadow dx="0" dy={6 / scale} stdDeviation={10 / scale} floodColor="#111018" floodOpacity="0.14" />
          </filter>
        </defs>

        {/* THE ROOM IS A SHEET ON A DESK (2026-10-16, owner's review). It was a
            dashed outline on a flat blue box, which read as a placeholder rather
            than as a design tool. Now the floor is a white sheet with a soft
            shadow on a dotted surface, the way layout tools draw a page — and
            its edges are still exactly where `toPercent` clamps a drag to.
            Every layer here ignores the pointer, so a press on the floor still
            reaches the canvas (box-select, panning). */}
        <rect
          x={view.x} y={view.y} width={view.width} height={view.height}
          fill="url(#es-map-surface)" style={{ pointerEvents: 'none' }}
        />
        <rect
          x={0} y={0} width={world.width} height={world.height}
          rx={6}
          fill={look?.floor || 'var(--es-surface)'}
          stroke="var(--es-border-strong)"
          strokeWidth={1.25}
          vectorEffect="non-scaling-stroke"
          filter="url(#es-map-room-shadow)"
          style={{ pointerEvents: 'none' }}
        />

        {snapToGrid && (
          <rect
            x={0} y={0} width={world.width} height={world.height}
            fill="url(#es-map-grid)" style={{ pointerEvents: 'none' }}
          />
        )}

        {/* ZONES FIRST — SVG has no z-index, so paint order is the only thing
            that keeps a dance floor from covering the seats around it. */}
        <g className="es-layer-zones">
        {visible.zones.map((zone) => (
          <ZoneShape
            key={zone.id}
            zone={zone}
            world={world}
            selected={selection.has('zone', zone.id)}
            interactive
            scale={scale}
            look={look}
            onPointerDown={(e) => interaction.onElementPointerDown(e, 'zone', zone.id)}
            onKeyDown={(e) => onNudge(e, 'zone', zone.id)}
          >
            {soleZone === zone.id && (
              <SelectionHandles
                width={zoneBox(zone, world).w}
                height={zoneBox(zone, world).h}
                scale={scale}
                resizable
                onRotateStart={(e) => interaction.onRotateStart(e, 'zone', zone.id)}
                onResizeStart={(e) => interaction.onResizeStart(e, zone.id)}
              />
            )}
          </ZoneShape>
        ))}
        </g>

        {/* VENDOR BOOTHS (2026-11-22): on the floor with the areas, under the
            seats, on a layer of their own so "Areas" can be hidden without
            hiding the stock vendors are sold. */}
        <g className="es-layer-booths">
        {visible.booths.map((zone) => (
          <BoothShape
            key={zone.id}
            zone={zone}
            world={world}
            state={boothInfo?.states?.[zone.id] || null}
            color={boothColor(boothInfo?.boothTypes || [], zone.boothTypeId)}
            selected={selection.has('zone', zone.id)}
            interactive
            onPointerDown={(e) => interaction.onElementPointerDown(e, 'zone', zone.id)}
            onKeyDown={(e) => onNudge(e, 'zone', zone.id)}
          >
            {soleZone === zone.id && (
              <SelectionHandles
                width={zoneBox(zone, world).w}
                height={zoneBox(zone, world).h}
                scale={scale}
                resizable
                onRotateStart={(e) => interaction.onRotateStart(e, 'zone', zone.id)}
                onResizeStart={(e) => interaction.onResizeStart(e, zone.id)}
              />
            )}
          </BoothShape>
        ))}
        </g>

        {visible.tables.map((table) => (
          <EditableTable
            key={keyOf(table)}
            table={table}
            colour={tintOf(table)}
            palette={palette}
            unavailable={!!unavailableByTable?.get(keyOf(table))}
            selected={selection.has('table', keyOf(table))}
            // Handles only when ONE thing is selected. A "select all" that
            // sprouted a rotate grip on every table would bury the map under
            // its own controls.
            showHandles={soleTable === keyOf(table)}
            scale={scale}
            sold={soldByTable?.get(keyOf(table)) || 0}
            world={world}
            look={look}
            onPointerDown={(e) => interaction.onElementPointerDown(e, 'table', keyOf(table))}
            onKeyDown={(e) => onNudge(e, 'table', keyOf(table))}
            onRotateStart={(e) => interaction.onRotateStart(e, 'table', keyOf(table))}
          />
        ))}
        {wallTool?.preview}
      </svg>

      {/* The marquee is drawn as an overlay in SCREEN pixels, which is the same
          space it is tracked and hit-tested in. Drawing it inside the SVG would
          mean converting to world units on every frame and converting back on
          release — two chances for the box you saw and the box that selected to
          disagree. */}
      {interaction.marquee && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute rounded-sm border border-dashed border-accent bg-accent/10"
          style={{
            left: Math.min(interaction.marquee.x0, interaction.marquee.x1),
            top: Math.min(interaction.marquee.y0, interaction.marquee.y1),
            width: Math.abs(interaction.marquee.x1 - interaction.marquee.x0),
            height: Math.abs(interaction.marquee.y1 - interaction.marquee.y0),
          }}
        />
      )}

      {tables.length === 0 && zones.length === 0 && (emptyState || (
        <p className="pointer-events-none absolute inset-0 grid place-items-center px-6 text-center text-sm text-subtle">
          Add seating and areas from Add to layout.
        </p>
      ))}

      {/* A pill on the surface rather than loose text, so it reads as help
          and not as part of the plan. */}
      {/* 2026-11-19: a bare scroll no longer moves the map (it scrolls the
          page), except in full screen. */}
      <p className="es-mapcanvas__hint">
        Ctrl + scroll to zoom · Space + drag to pan
      </p>
      <MapGestureHint hint={panzoom.hint} />
    </div>
  );
}
