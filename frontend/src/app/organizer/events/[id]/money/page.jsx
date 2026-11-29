import FeesPayouts from './FeesPayouts';

export const metadata = {
  title: 'Fees & payouts',
  robots: { index: false, follow: false },
};

export default async function FeesPayoutsPage({ params }) {
  const { id } = await params;
  return <FeesPayouts eventId={id} />;
}
