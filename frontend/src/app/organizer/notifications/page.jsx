import AppNotificationsConsole from '../../components/appNotifications/AppNotificationsConsole';

export const metadata = {
  title: 'App notifications',
  robots: { index: false, follow: false },
};

/** Organizer › App notifications (2026-12-02): to people holding tickets for your events. */
export default function OrganizerAppNotificationsPage() {
  return <AppNotificationsConsole scope="organizer" />;
}
