import { useEffect, useMemo, useRef, useState, type ComponentType, type Ref } from 'react';
import { ActivityIndicator, StyleSheet, View, type ViewStyle } from 'react-native';
import { WebView as WebViewClass, type WebViewMessageEvent, type WebViewProps } from 'react-native-webview';

import { API_URL } from '@/api/client';
import type { SeatMap } from '@/api/types';
import { colors } from '@/ui/theme';

import type { MapSeat, MapTable } from './model';

/**
 * THE VENUE IN 3D (owner, 2026-12-01: "3D is not available" → add it).
 *
 * The website already draws the room in 3D and the view from any seat in 360°
 * (three.js, frontend/src/app/components/venue). A React Native screen cannot
 * run three.js without WebGL, and a web view is the one place it has WebGL, so
 * this shows the website's own 3D in a web view: /app-view/room/<slug>, a
 * page with nothing on it but the room (frontend/src/app/app-view/room).
 *
 * THE APP STAYS IN CHARGE OF THE CHOICE. The page fetches nothing: it is sent
 * the seat map this screen already has (so private tables, taken seats and
 * prices match the 2D map exactly), and the current selection. A tap in 3D is
 * reported back as "seat X" or "table Y" and goes through the same `onSeat` /
 * `onTable` as a tap on the 2D map — the per-order limit, open tables and the
 * private-table message all apply unchanged — and the new selection is sent
 * back to recolour the room. RoomEmbed.jsx documents the messages.
 *
 * Needs `react-native-webview`, a native module: it arrives with a new store
 * build, not over the air.
 */
type Props = {
  slug: string;
  data: SeatMap;
  selectedSeatIds: string[];
  /** A whole table, and tables with places chosen: both drawn as chosen. */
  selectedTableIds: string[];
  focusTierId: string | null;
  onSeat: (seat: MapSeat) => void;
  onTable: (table: MapTable) => void;
  /** A private table was tapped. */
  onLocked: (table: MapTable) => void;
  /** The phone could not draw 3D (no WebGL, the GPU gave up). */
  onUnavailable: () => void;
  style?: ViewStyle;
};

/**
 * The package declares `class WebView<P = undefined>` with props
 * `WebViewProps & P` — and `X & undefined` is `never` under strict
 * TypeScript, so no prop type-checks. The same component, typed as it is used.
 */
type WebViewHandle = { injectJavaScript: (script: string) => void; reload: () => void };
const WebView = WebViewClass as unknown as ComponentType<WebViewProps & { ref?: Ref<WebViewHandle> }>;

/** The website: EXPO_PUBLIC_SITE_URL in development, else the API's own host. */
export const SITE_URL = (process.env.EXPO_PUBLIC_SITE_URL || API_URL.replace(/\/api\/v1$/, '')).replace(/\/+$/, '');

export function Room3DView({ slug, data, selectedSeatIds, selectedTableIds, focusTierId, onSeat, onTable, onLocked, onUnavailable, style }: Props) {
  const web = useRef<WebViewHandle>(null);
  const [ready, setReady] = useState(false);
  const uri = `${SITE_URL}/app-view/room/${encodeURIComponent(slug)}`;

  const seatById = useMemo(() => new Map(data.seats.map((s) => [s.id, s as MapSeat])), [data]);
  const tableById = useMemo(() => new Map(data.tables.map((t) => [t.id, t as MapTable])), [data]);

  const post = (message: unknown) => {
    web.current?.injectJavaScript(`window.esRoom && window.esRoom(${JSON.stringify(message)}); true;`);
  };

  // The map: on first contact and whenever it is refetched (a seat taken).
  useEffect(() => {
    if (ready) post({ type: 'map', map: data });
  }, [ready, data]);

  const selectionKey = `${selectedSeatIds.join(',')}|${selectedTableIds.join(',')}|${focusTierId ?? ''}`;
  useEffect(() => {
    if (ready) post({ type: 'selection', seatIds: selectedSeatIds, tableIds: selectedTableIds, focusTierIds: focusTierId ? [focusTierId] : [] });
  }, [ready, selectionKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const onMessage = (e: WebViewMessageEvent) => {
    let m: { type?: string; id?: string };
    try { m = JSON.parse(e.nativeEvent.data); } catch { return; }
    if (m.type === 'ready') { setReady(true); return; }
    if (m.type === 'noview') { onUnavailable(); return; }
    if (m.type === 'seat' && m.id) {
      const seat = seatById.get(m.id);
      if (seat) onSeat(seat);
      return;
    }
    if ((m.type === 'table' || m.type === 'locked') && m.id) {
      const table = tableById.get(m.id);
      if (!table) return;
      if (m.type === 'locked') onLocked(table); else onTable(table);
    }
  };

  return (
    <View style={[styles.box, style]}>
      <WebView
        ref={web}
        source={{ uri }}
        originWhitelist={[SITE_URL]}
        onMessage={onMessage}
        // A page reload (the web view's process was dropped) asks for the map again.
        onLoadStart={() => setReady(false)}
        onError={onUnavailable}
        onHttpError={onUnavailable}
        onContentProcessDidTerminate={() => web.current?.reload()}
        onRenderProcessGone={() => web.current?.reload()}
        // Showtime's music starts with the room (the website's autoShow).
        mediaPlaybackRequiresUserAction={false}
        allowsInlineMediaPlayback
        setSupportMultipleWindows={false}
        bounces={false}
        overScrollMode="never"
        style={styles.web}
        startInLoadingState
        renderLoading={() => (
          <View style={styles.loading}><ActivityIndicator color={colors.accent} /></View>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { overflow: 'hidden' },
  web: { flex: 1, backgroundColor: colors.white },
  loading: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.white },
});
