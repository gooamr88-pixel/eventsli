import AppNotificationsConsole from '../../components/appNotifications/AppNotificationsConsole';

export const metadata = {
  title: 'App notifications',
  robots: { index: false, follow: false },
};

/** Admin › App notifications (2026-12-02): write and send to app users. */
export default function AdminAppNotificationsPage() {
  return <AppNotificationsConsole scope="admin" />;
}
