import OfflinePayments from './OfflinePayments';

export const metadata = {
  title: 'Offline payments',
  robots: { index: false, follow: false },
};

const UUID = /^[0-9a-f-]{36}$/i;

export default async function OfflinePaymentsPage({ searchParams }) {
  const params = (await searchParams) || {};
  const organizerId = typeof params.organizerId === 'string' && UUID.test(params.organizerId) ? params.organizerId : '';
  const eventId = typeof params.eventId === 'string' && UUID.test(params.eventId) ? params.eventId : '';
  return <OfflinePayments initialOrganizerId={organizerId} eventId={eventId} />;
}
