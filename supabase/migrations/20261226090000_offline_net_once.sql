-- ═══════════════════════════════════════════════════════════════════════════
-- "NET" COUNTED ZELLE COMMISSION TWICE (found 2026-11-29, building the
-- organizer's Fees & payouts page).
--
-- A door sale stores organizer_net_cents = what the buyer paid (the commission
-- is owed on top, invoiced later). An OFFLINE reservation (manual_source =
-- 'online', migration 20261122090000) stores organizer_net_cents ALREADY net
-- of the commission. These three functions subtracted the commission from
-- every manual order, so an offline sale's commission came off twice.
--
-- Each function below is its latest definition (20260915140000) unchanged
-- except for that one condition: only door sales have it taken off here.
-- ═══════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION event_order_totals(p_event_id UUID, p_status TEXT DEFAULT 'paid', p_channel TEXT DEFAULT NULL)
RETURNS JSONB
LANGUAGE sql STABLE
SET search_path = public
AS $$
  WITH o AS (
    SELECT * FROM orders
     WHERE event_id = p_event_id
       AND (p_status = 'all' OR status::text = p_status)
       AND (p_channel IS NULL OR channel::text = p_channel)
  )
  SELECT jsonb_build_object(
    'totals', COALESCE((
      SELECT jsonb_object_agg(currency, jsonb_build_object(
               'orders', n, 'tickets', tickets, 'grossCents', gross,
               'netCents', net, 'commissionCents', commission))
        FROM (
          SELECT currency, count(*) AS n, COALESCE(sum(quantity), 0) AS tickets,
                 COALESCE(sum(buyer_total_cents), 0) AS gross,
                 COALESCE(sum(organizer_net_cents
                   - CASE WHEN channel = 'manual' AND manual_source = 'door' THEN commission_cents + commission_tax_cents ELSE 0 END), 0) AS net,
                 COALESCE(sum(commission_cents + commission_tax_cents), 0) AS commission
            FROM o GROUP BY currency
        ) t
    ), '{}'::jsonb),
    'byChannel', jsonb_build_object(
      'stripe', (SELECT count(*) FROM o WHERE channel = 'stripe'),
      'manual', (SELECT count(*) FROM o WHERE channel = 'manual')
    )
  );
$$;

CREATE OR REPLACE FUNCTION event_sales_summary(p_event_id UUID, p_days INT DEFAULT 30)
RETURNS JSONB
LANGUAGE sql STABLE
SET search_path = public
AS $$
  WITH ev AS (
    SELECT id, currency, timezone FROM events WHERE id = p_event_id
  ),
  win AS (SELECT LEAST(GREATEST(p_days, 1), 366) AS n),
  paid AS (
    SELECT * FROM orders WHERE event_id = p_event_id AND status = 'paid'
  ),
  sold AS (
    SELECT t.tier_id, t.status FROM tickets t JOIN paid o ON o.id = t.order_id
  ),
  days AS (
    SELECT generate_series(
      (now() AT TIME ZONE (SELECT timezone FROM ev))::date - ((SELECT n FROM win) - 1),
      (now() AT TIME ZONE (SELECT timezone FROM ev))::date,
      interval '1 day'
    )::date AS d
  ),
  daily AS (
    SELECT (paid_at AT TIME ZONE (SELECT timezone FROM ev))::date AS d,
           count(*) AS orders, sum(quantity) AS tickets, sum(buyer_total_cents) AS gross
      FROM paid WHERE paid_at IS NOT NULL GROUP BY 1
  )
  SELECT jsonb_build_object(
    'currency',        (SELECT currency FROM ev),
    'orders',          (SELECT count(*) FROM paid),
    'tickets',         (SELECT COALESCE(sum(quantity), 0) FROM paid),
    'grossCents',      (SELECT COALESCE(sum(buyer_total_cents), 0) FROM paid),
    -- CHANGED: door sales count net of the commission the organizer owes.
    'netCents',        (SELECT COALESCE(sum(organizer_net_cents
                          - CASE WHEN channel = 'manual' AND manual_source = 'door' THEN commission_cents + commission_tax_cents ELSE 0 END), 0)
                          FROM paid),
    'commissionCents', (SELECT COALESCE(sum(commission_cents + commission_tax_cents), 0) FROM paid),
    'byChannel', jsonb_build_object(
      'stripe', (SELECT jsonb_build_object('orders', count(*), 'grossCents', COALESCE(sum(buyer_total_cents), 0))
                   FROM paid WHERE channel = 'stripe'),
      'manual', (SELECT jsonb_build_object('orders', count(*), 'grossCents', COALESCE(sum(buyer_total_cents), 0))
                   FROM paid WHERE channel = 'manual')
    ),
    'tiers', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'id', tt.id, 'name', tt.name, 'priceCents', tt.price_cents, 'quantity', tt.quantity,
               'sold', (SELECT count(*) FROM sold s WHERE s.tier_id = tt.id AND s.status <> 'void'))
             ORDER BY tt.sort_order, tt.created_at)
        FROM ticket_tiers tt WHERE tt.event_id = p_event_id
    ), '[]'::jsonb),
    'seats', (
      SELECT jsonb_build_object(
               'total',   count(*),
               'sold',    count(*) FILTER (WHERE s.status = 'sold'),
               'held',    count(*) FILTER (WHERE s.status = 'held'),
               'blocked', count(*) FILTER (WHERE s.status = 'blocked'))
        FROM seats s JOIN venue_maps vm ON vm.id = s.venue_map_id
       WHERE vm.event_id = p_event_id
    ),
    'admissions', (
      SELECT jsonb_build_object(
               'issued',   count(*) FILTER (WHERE status <> 'void'),
               'admitted', count(*) FILTER (WHERE status = 'scanned'),
               'void',     count(*) FILTER (WHERE status = 'void'))
        FROM sold
    ),
    'timeline', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'date', days.d,
               'orders', COALESCE(daily.orders, 0),
               'tickets', COALESCE(daily.tickets, 0),
               'grossCents', COALESCE(daily.gross, 0))
             ORDER BY days.d)
        FROM days LEFT JOIN daily ON daily.d = days.d
    ), '[]'::jsonb)
  )
  WHERE EXISTS (SELECT 1 FROM ev);
$$;

CREATE OR REPLACE FUNCTION organizer_dashboard_summary(p_organizer_id UUID, p_days INT DEFAULT 30)
RETURNS JSONB
LANGUAGE sql STABLE
SET search_path = public
AS $$
  WITH win AS (SELECT LEAST(GREATEST(p_days, 1), 366) AS n),
  evs AS (
    SELECT id, title, slug, status, starts_at, ends_at, timezone, venue_name
      FROM events WHERE organizer_id = p_organizer_id
  ),
  paid AS (
    SELECT * FROM orders WHERE organizer_id = p_organizer_id AND status = 'paid'
  ),
  tix AS (
    SELECT t.status, t.event_id FROM tickets t JOIN paid o ON o.id = t.order_id
  ),
  days AS (
    SELECT generate_series(current_date - ((SELECT n FROM win) - 1), current_date, interval '1 day')::date AS d
  ),
  -- CHANGED: a sale lands on the calendar day at ITS OWN event, as it does on
  -- the event's page. It was bucketed in UTC here, so "sold on Friday" could
  -- differ between the two screens for the same order.
  daily AS (
    SELECT day, jsonb_object_agg(currency, jsonb_build_object(
             'orders', orders, 'tickets', tickets, 'grossCents', gross)) AS by_currency
      FROM (
        SELECT (o.paid_at AT TIME ZONE e.timezone)::date AS day, o.currency,
               count(*) AS orders, sum(o.quantity) AS tickets, sum(o.buyer_total_cents) AS gross
          FROM paid o JOIN evs e ON e.id = o.event_id
         WHERE o.paid_at >= now() - make_interval(days => (SELECT n FROM win) + 1)
         GROUP BY 1, 2
      ) g
     GROUP BY day
  )
  SELECT jsonb_build_object(
    'events', (
      SELECT jsonb_build_object(
               'total', count(*),
               'draft', count(*) FILTER (WHERE status = 'draft'),
               'pendingReview', count(*) FILTER (WHERE status = 'pending_review'),
               'rejected', count(*) FILTER (WHERE status = 'rejected'),
               'published', count(*) FILTER (WHERE status = 'published'),
               'suspended', count(*) FILTER (WHERE status = 'suspended'),
               'cancelled', count(*) FILTER (WHERE status = 'cancelled'),
               'completed', count(*) FILTER (WHERE status = 'completed'))
        FROM evs
    ),
    'sales', COALESCE((
      SELECT jsonb_object_agg(currency, jsonb_build_object(
               'orders', orders, 'tickets', tickets, 'grossCents', gross,
               'netCents', net, 'commissionCents', commission))
        FROM (
          SELECT currency, count(*) AS orders, sum(quantity) AS tickets,
                 sum(buyer_total_cents) AS gross,
                 -- CHANGED: door sales net of the commission owed on them.
                 sum(organizer_net_cents
                   - CASE WHEN channel = 'manual' AND manual_source = 'door' THEN commission_cents + commission_tax_cents ELSE 0 END) AS net,
                 sum(commission_cents + commission_tax_cents) AS commission
            FROM paid GROUP BY currency
        ) s
    ), '{}'::jsonb),
    'admissions', (
      SELECT jsonb_build_object(
               'issued', count(*) FILTER (WHERE status <> 'void'),
               'admitted', count(*) FILTER (WHERE status = 'scanned'))
        FROM tix
    ),
    'timeline', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('date', days.d, 'byCurrency', COALESCE(daily.by_currency, '{}'::jsonb))
             ORDER BY days.d)
        FROM days LEFT JOIN daily ON daily.day = days.d
    ), '[]'::jsonb),
    'upcoming', COALESCE((
      SELECT jsonb_agg(q.j ORDER BY q.k)
        FROM (
          SELECT e.starts_at AS k, jsonb_build_object(
                   'id', e.id, 'title', e.title, 'slug', e.slug, 'startsAt', e.starts_at,
                   'timezone', e.timezone, 'venue', e.venue_name,
                   'ticketsSold', (SELECT count(*) FROM tix WHERE tix.event_id = e.id AND tix.status <> 'void')) AS j
            FROM evs e
           WHERE e.status = 'published' AND e.starts_at > now()
           ORDER BY e.starts_at
           LIMIT 5
        ) q
    ), '[]'::jsonb),
    'recentOrders', COALESCE((
      SELECT jsonb_agg(q.j ORDER BY q.k DESC)
        FROM (
          SELECT COALESCE(o.paid_at, o.created_at) AS k, jsonb_build_object(
                   'id', o.id, 'eventId', o.event_id, 'eventTitle', e.title,
                   'eventTimezone', e.timezone,
                   'buyerName', COALESCE(p.full_name, o.guest_name),
                   'buyerEmail', COALESCE(p.email::text, o.guest_email::text),
                   'tickets', o.quantity, 'totalCents', o.buyer_total_cents,
                   'currency', o.currency, 'channel', o.channel,
                   'paidAt', COALESCE(o.paid_at, o.created_at)) AS j
            FROM paid o
            JOIN evs e ON e.id = o.event_id
            LEFT JOIN profiles p ON p.id = o.user_id
           ORDER BY COALESCE(o.paid_at, o.created_at) DESC
           LIMIT 8
        ) q
    ), '[]'::jsonb),
    'invoices', (
      SELECT jsonb_build_object(
               'open', count(*) FILTER (WHERE status IN ('open', 'submitted', 'overdue')),
               'overdue', count(*) FILTER (WHERE status = 'overdue'
                                           OR (status IN ('open', 'submitted') AND due_at < now())))
        FROM invoices WHERE organizer_id = p_organizer_id
    )
  );
$$;
