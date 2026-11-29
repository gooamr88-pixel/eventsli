'use client';

import React from 'react';
import {
  SEAT_RADIUS, tableBody, seatPositions, toWorld, normaliseShape, tableScale, tableLabelSize,
} from '../../../../components/seating/seatingGeometry';
import TableBodyShape from '../../../../components/seating/TableBodyShape';
import {
  inkOn, lookFont, tablePaint, seatDisplay, CHAIR, CHAIR_EDGE, CHAIR_FADED_OPACITY,
} from '../../../../components/seating/mapStyle';
import {
  SeatShape, SeatNumber, RowLetters, rowLetterOf, seatInk, showsNumbers,
} from '../../../../components/seating/SeatGlyph';
import { readSeatTiers, seatLabels } from '../../../../components/seating/seatNumbering';
import { LockBadge } from '../../../../components/seating/SeatMapCanvas';
import SelectionHandles from './SelectionHandles';
import { keyOf } from './useMapDraft';

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * One table on the editor's canvas.
 *
 * Extracted from `EditorCanvas` and memoized, and the memo is not premature. A
 * drag re-renders the canvas on every pointermove; without this, every frame
 * rebuilds all four hundred tables and their seat rings — a 400-table room at
 * ten seats each is four thousand circles per frame. With it, a frame touches
 * only the tables whose props actually changed, which during a drag is the ones
 * being dragged.
 *
 * NOTHING POSITIONAL IS DECIDED HERE. Every coordinate comes from
 * `seatingGeometry`, the same module the buyer's map reads — that is what makes
 * "a map saved by the organizer renders identically on the buyer's page" a
 * property of the code rather than a thing that happens to be true today.
 * `mapRoundTrip.test.jsx` fails if this file grows its own arithmetic.
 * ─────────────────────────────────────────────────────────────────────────────
 */
const EditableTable = React.memo(function EditableTable({
  table, colour, selected, showHandles, scale, sold, world, look = null, unavailable = false,
  // Each ticket type's colour (venueModel.tierPalette): seats with a type of
  // their own are drawn in it (2026-11-28).
  palette = null,
  onPointerDown, onKeyDown, onRotateStart,
}) {
  const pos = toWorld(table.position, world);
  const shape = normaliseShape(table.shape);
  const body = tableBody(shape, table.seatCount, table.style);
  const layout = seatPositions(shape, table.seatCount, table.style);
  // The table's own size (tableScale) is applied as an SVG scale around
  // everything below, so a line meant to be N screen pixels divides by it too.
  const size = tableScale(table.style);
  const drawn = scale * size;

  const inv = (n) => n / Math.max(drawn, 0.0001);
  // THE MAP'S COLOUR RULES (mapStyle.js), exactly as the buyer's map draws
  // them: the table's own colour, then its category's or ticket type's
  // (`colour`), then the look's; chairs round a table black; a row's seats in
  // the row's colour.
  const paint = tablePaint(table, look, { fill: colour });
  const fill = paint.fill || 'var(--es-surface)';
  const stroke = selected ? 'var(--es-accent)' : paint.stroke || (paint.fill ? 'none' : 'var(--es-border-strong)');
  const strokeWidth = selected ? inv(2) : paint.strokeWidth ?? inv(1.2);
  const font = lookFont(look);
  const hasBody = body.kind !== 'none';
  const seatPaint = hasBody ? CHAIR : paint.seat || paint.tint || look?.seat || 'var(--es-seat-available)';
  // The map look's seat display, exactly as the buyer's map draws it
  // (SeatGlyph): square seats, numbers once a seat is big enough on screen,
  // and each row's letter at its ends.
  const display = seatDisplay(look);
  const numbers = display.numbers && showsNumbers(drawn * SEAT_RADIUS * 2);
  // Theatre numbering (seatNumbering.js): the number each seat will carry.
  const labels = numbers ? seatLabels(table) : null;
  const ownTiers = readSeatTiers(table);

  return (
    <g
      transform={`translate(${pos.x} ${pos.y}) rotate(${pos.rotation}) scale(${size})`}
      data-table-key={keyOf(table)}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
      style={{ cursor: 'move' }}
      role="button"
      tabIndex={0}
      aria-label={`Table ${table.label}, ${table.seatCount} seats${table.isPrivate ? ', private' : ''}${unavailable ? ', unavailable' : ''}${selected ? ', selected' : ''}`}
    >
      {/* Drawn UNDER the body so a click near a seat still grabs the table.
          Without it, the gaps between seats are dead space on a round table,
          which is most of its circumference. */}
      <circle
        r={Math.max(body.width, body.height) / 2 + SEAT_RADIUS * 2.5}
        fill="transparent"
      />

      {/* A halo rather than a thicker outline. The outline is the table's own
          edge and thickening it changes the shape the organizer is judging the
          layout by; a ring outside it reads as selection at any zoom without
          making a 10-top look like a 12-top. */}
      {selected && body.kind !== 'none' && (
        <SelectedHalo body={body} inv={inv} />
      )}

      <TableBodyShape body={body} fill={fill} stroke={stroke} strokeWidth={strokeWidth} opacity={unavailable ? 0.45 : 1} />

      {layout.map((point, index) => {
        // Seats that have SOLD are drawn in the sold ink, and this is the
        // one thing on the editor's canvas that is not about layout: it is
        // why a table refuses to be deleted. Finding that out from a red
        // save error, after rearranging the room around it, is the version
        // of this that wastes an afternoon.
        // A chair is always black: a sold one is faded rather than
        // recoloured; a row's sold seat keeps the sold ink.
        const soldSeat = index < sold && !hasBody;
        const own = ownTiers[String(index + 1)];
        const ownFill = !hasBody && own && own !== table.tierId ? palette?.get(own) || null : null;
        const fillOf = soldSeat ? 'var(--es-seat-sold)' : ownFill || seatPaint;
        const opacity = unavailable || index < sold ? (hasBody ? CHAIR_FADED_OPACITY : 0.6) : 0.95;
        return (
          <g key={`${keyOf(table)}-s${index}`} transform={`translate(${point.x} ${point.y})`}>
            <SeatShape
              square={display.square} angle={point.angle}
              fill={fillOf}
              stroke={hasBody ? CHAIR_EDGE : 'none'}
              strokeWidth={hasBody ? inv(0.8) : 0}
              opacity={opacity}
            />
            {numbers && (
              <SeatNumber
                text={labels?.[index] ?? String(index + 1)} angle={point.angle} turn={pos.rotation} opacity={opacity}
                fill={hasBody ? '#ffffff' : seatInk(fillOf, soldSeat ? 'sold' : 'available')}
              />
            )}
          </g>
        );
      })}

      {!hasBody && display.rowLabels && (
        <RowLetters
          letter={rowLetterOf(table)} seatCount={table.seatCount} style={table.style}
          turn={pos.rotation} fill={look?.label || null} font={font}
        />
      )}

      {body.kind !== 'none' && (
        <text
          transform={`translate(0 ${body.labelY || 0}) rotate(${-pos.rotation})`}
          y={4} textAnchor="middle"
          className={paint.label || paint.fill ? 'es-layer-label' : 'fill-ink es-layer-label'}
          fill={paint.label || inkOn(paint.fill) || undefined}
          style={{ fontSize: tableLabelSize(shape, body, table.style), fontWeight: font.fontWeight, fontFamily: font.fontFamily, pointerEvents: 'none' }}
        >
          {table.label}
          {/* Said on the table, as the buyer's map says it. */}
          {unavailable && body.width >= 44 && body.height >= 36 && (
            <tspan x={0} dy={13} style={{ fontSize: 9.5, fontWeight: 700 }}>Unavailable</tspan>
          )}
          {/* Open seating (2026-11-29): places, not seats — as buyers will see it. */}
          {!unavailable && table.placesOpen && body.width >= 44 && body.height >= 36 && (
            <tspan x={0} dy={13} style={{ fontSize: 9.5, fontWeight: 700 }}>Open seating</tspan>
          )}
        </text>
      )}

      {/* A private table shows its lock here exactly as buyers see it on
          their map (2026-11-24: private tables are listed, behind a
          password, not hidden). */}
      {table.isPrivate && (
        <g
          transform={`translate(0 ${hasBody ? -(body.height / 2) - SEAT_RADIUS * 2.6 : -SEAT_RADIUS * 2.4}) rotate(${-pos.rotation})`}
          style={{ pointerEvents: 'none' }}
          aria-hidden="true"
        >
          <LockBadge />
        </g>
      )}

      {showHandles && (
        <SelectionHandles
          width={body.width}
          height={body.height || SEAT_RADIUS * 2}
          scale={drawn}
          resizable={false}
          onRotateStart={onRotateStart}
        />
      )}
    </g>
  );
}, (a, b) => (
  // Hand-written rather than shallow-default because `table` is replaced
  // wholesale on every edit and the rest are primitives — so this is the
  // shallow comparison, stated, minus the handler identities that change on
  // every parent render and would defeat the memo entirely.
  a.table === b.table && a.colour === b.colour && a.palette === b.palette && a.unavailable === b.unavailable && a.look === b.look && a.selected === b.selected
  && a.showHandles === b.showHandles && a.scale === b.scale && a.sold === b.sold && a.world === b.world
));

export default EditableTable;

/** The selection ring, outside the table's own edge. */
function SelectedHalo({ body, inv }) {
  return (
    <TableBodyShape
      body={body} pad={inv(4)}
      fill="none" stroke="var(--es-accent)" strokeWidth={inv(1.5)} opacity={0.45}
    />
  );
}
