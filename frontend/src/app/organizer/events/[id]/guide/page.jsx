import GuideEditor from './GuideEditor';

export const metadata = {
  title: 'Event day guide',
  robots: { index: false, follow: false },
};

/** Know before you go + the organizer's tips, for the app's Event Day page (2026-12-04). */
export default async function GuidePage({ params }) {
  const { id } = await params;
  return <GuideEditor eventId={id} />;
}
