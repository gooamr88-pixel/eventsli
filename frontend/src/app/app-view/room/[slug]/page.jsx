import RoomEmbed from './RoomEmbed';

/**
 * THE PHONE APP'S 3D ROOM (2026-12-01).
 *
 * The attendee app (attendee/) draws its own 2D seat map, but not the 3D room:
 * three.js needs WebGL, and a web view is how a React Native app gets it. So
 * the app's Seating Map has a 3D button that opens THIS page in a web view.
 * It is the website's own 3D and 360° views (VenueExperience) with nothing
 * around them: no header, no footer, no basket.
 *
 * The page fetches nothing. The app sends the seat map it already has and its
 * current choice (RoomEmbed.jsx says how), so what the 3D room shows is
 * exactly what the app's 2D map shows — the same private tables unlocked, the
 * same seats taken — and a seat tapped here is chosen by the APP's rules (the
 * per-order limit, open tables), not this page's.
 *
 * Opened in a browser it waits for an app that never speaks, and says so.
 */
export const metadata = {
  title: 'Venue in 3D',
  robots: { index: false, follow: false },
};

export default async function AppRoomPage({ params }) {
  const { slug } = await params;
  return <RoomEmbed slug={slug} />;
}
