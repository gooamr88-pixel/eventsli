/**
 * The admin console's destination map (BRD §19–§20).
 *
 * `/admin` keeps rendering the approval queue, as it always has, so existing
 * links to it still land where they did. The overview is its own route.
 */
export function adminNavGroups() {
  return [
    {
      id: 'home',
      label: null,
      items: [
        { key: 'overview', label: 'Overview', icon: 'chart', href: '/admin/overview' },
      ],
    },
    {
      id: 'review',
      label: 'Events',
      items: [
        { key: 'approvals', label: 'Approvals', icon: 'check', href: '/admin', exact: true },
        { key: 'events', label: 'All events', icon: 'calendar', href: '/admin/events' },
        { key: 'cancellations', label: 'Cancellation requests', icon: 'ban', href: '/admin/cancellations' },
        // The content rule (2026-12-04): reports from the public, restricted venues.
        { key: 'content-rule', label: 'Content rule', icon: 'flag', href: '/admin/content-rule' },
        // Discovery (2026-12-05): list engagement, ranking weights, the free-listing cap.
        { key: 'discovery', label: 'Discovery', icon: 'trend', href: '/admin/discovery' },
      ],
    },
    {
      id: 'people',
      label: 'People',
      items: [
        { key: 'organizers', label: 'Organizers', icon: 'briefcase', href: '/admin/organizers' },
        { key: 'users', label: 'Accounts', icon: 'users', href: '/admin/users' },
      ],
    },
    {
      // Book a demo (2026-11-19): the bookings from /demo, and its settings.
      id: 'sales',
      label: 'Sales',
      items: [
        { key: 'demo', label: 'Demo bookings', icon: 'calendarPlus', href: '/admin/demo' },
        // VIP Services with WhatsApp (2026-11-28): requests, the inbox, settings.
        { key: 'vip', label: 'VIP Services', icon: 'crown', href: '/admin/vip' },
      ],
    },
    {
      id: 'money',
      label: 'Money',
      items: [
        { key: 'invoices', label: 'Commission invoices', icon: 'receipt', href: '/admin/invoices' },
        // Zelle, bank transfer, cash (2026-11-29): every payment taken outside
        // Stripe, who confirmed it and the commission it owes.
        { key: 'offline-payments', label: 'Offline payments', icon: 'bank', href: '/admin/payments' },
      ],
    },
    {
      // Global SMS (admin/sms): the overview links every other SMS section.
      id: 'messaging',
      label: 'Messaging',
      items: [
        // Notifications to the Eventsli app, written by hand (2026-12-02).
        { key: 'app-notifications', label: 'App notifications', icon: 'bell', href: '/admin/notifications' },
        { key: 'sms', label: 'SMS overview', icon: 'chat', href: '/admin/sms', exact: true },
        { key: 'sms-countries', label: 'SMS countries', icon: 'globe', href: '/admin/sms/countries' },
        { key: 'sms-campaigns', label: 'SMS campaigns', icon: 'send', href: '/admin/sms/campaigns' },
        { key: 'sms-log', label: 'SMS delivery log', icon: 'list', href: '/admin/sms/messages' },
      ],
    },
    {
      id: 'storefront',
      label: 'Storefront',
      items: [
        { key: 'content', label: 'Homepage content', icon: 'layers', href: '/admin/content' },
        // Event templates (2026-11-19): Eventsli's, shared with every organizer.
        { key: 'templates', label: 'Event templates', icon: 'copy', href: '/admin/templates' },
        // Venue maps (2026-11-24): seating maps of real venues, map only.
        { key: 'venue-maps', label: 'Venue maps', icon: 'map', href: '/admin/venue-maps' },
      ],
    },
    {
      id: 'governance',
      label: 'Governance',
      items: [
        { key: 'settings', label: 'Settings', icon: 'settings', href: '/admin/settings' },
        { key: 'audit', label: 'Audit log', icon: 'list', href: '/admin/audit' },
        // Every platform log: download, archive, delete (2026-11-29).
        { key: 'logs', label: 'Logs & archives', icon: 'archive', href: '/admin/logs' },
      ],
    },
  ];
}

export const ADMIN_TABS = ['overview', 'approvals', 'events', 'users'];
