'use client';

import { useEffect, useMemo, useState } from 'react';
import VenueExperience from '../../../components/venue/VenueExperience';
import { readZones } from '../../../components/seating/layoutZones';
import { boothsToZones } from '../../../components/seating/boothZones';
import { worldOf } from '../../../components/seating/seatingGeometry';

/**
 * The app ⇄ page conversation (attendee/src/seating/Room3DView.tsx is the
 * other side). Plain JSON messages:
 *
 *   page → app  (window.ReactNativeWebView.postMessage)
 *     { type: 'ready' }                    — send me the map
 *     { type: 'seat',   id }               — a seat was tapped
 *     { type: 'table',  id }               — a table was chosen
 *     { type: 'locked', id }               — a private table was tapped
 *     { type: 'noview' }                   — 3D cannot draw on this device
 *
 *   app → page  (window.esRoom(message), injected by the web view)
 *     { type: 'map', map }                 — GET /public/events/:slug/seat-map, as the app has it
 *     { type: 'selection', seatIds, tableIds, focusTierIds }
 *
 * Nothing is chosen here: a tap is reported, the app decides, and the app's
 * new selection comes back and recolours the room.
 */
function send(message) {
  try { window.ReactNativeWebView?.postMessage(JSON.stringify(message)); } catch { /* no app: nothing to tell */ }
}

const EMPTY = { seatIds: new Set(), tableIds: new Set(), focus: null };
const VIEWS = ['3d', '360'];
/** How long to wait for the app before saying this page needs it. */
const NO_APP_MS = 6000;

export default function RoomEmbed({ slug }) {
  const [map, setMap] = useState(null);
  const [selection, setSelection] = useState(EMPTY);
  const [noApp, setNoApp] = useState(false);

  useEffect(() => {
    window.esRoom = (message) => {
      if (message?.type === 'map' && message.map) setMap(message.map);
      if (message?.type === 'selection') {
        setSelection({
          seatIds: new Set(message.seatIds || []),
          tableIds: new Set(message.tableIds || []),
          focus: message.focusTierIds?.length ? new Set(message.focusTierIds) : null,
        });
      }
    };
    send({ type: 'ready' });
    const t = setTimeout(() => { if (!window.ReactNativeWebView) setNoApp(true); }, NO_APP_MS);
    return () => { clearTimeout(t); delete window.esRoom; };
  }, []);

  // The venue's furniture and any vendor booths, as the seat page reads them.
  const zones = useMemo(() => {
    const base = readZones(map?.map?.layout);
    const vb = map?.vendorBooths;
    if (!vb?.plan) return base;
    return [...base, ...boothsToZones(vb.plan, worldOf(map?.map?.layout), {
      withState: { states: vb.booths || {}, boothTypes: vb.boothTypes || [] },
    })];
  }, [map]);

  if (!map) {
    return (
      <main className="es-buyer grid h-dvh place-items-center bg-surface p-6 text-center">
        {noApp ? (
          <p className="text-sm text-muted">
            This view opens inside the Eventsli app.{' '}
            <a className="text-accent underline" href={`/e/${encodeURIComponent(slug)}/seats`}>See the venue in 3D on the website</a>.
          </p>
        ) : (
          <p className="text-sm text-muted" role="status">Loading the venue…</p>
        )}
      </main>
    );
  }

  return (
    <main className="es-buyer bg-surface">
      <VenueExperience
        frameClassName="h-dvh p-2"
        boxClassName="min-h-0 flex-1"
        tables={map.tables || []}
        seats={map.seats || []}
        zones={zones}
        layout={map.map?.layout}
        tiers={map.tiers || []}
        categories={map.categories || []}
        eventTitle={map.event?.title || ''}
        screenFeed={map.screenFeed || null}
        selectedSeatIds={selection.seatIds}
        selectedTableIds={selection.tableIds}
        highlightTierIds={selection.focus}
        showVenueInfo={false}
        purchaseMode={map.event?.purchaseMode || 'seat_only'}
        currency={map.event?.currency || null}
        onSelectSeat={(seat) => send({ type: 'seat', id: seat.id })}
        onSelectTable={(table) => send({ type: 'table', id: table.id })}
        onLockedTable={(table) => send({ type: 'locked', id: table.id })}
        views={VIEWS}
        initialView="3d"
        onNoView={() => send({ type: 'noview' })}
        fullscreen={false}
      />
    </main>
  );
}
