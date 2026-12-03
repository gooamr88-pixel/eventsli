-- Per-event switch: may a buyer have their tickets emailed to them again
-- (2026-12-03). The app's "Resend my tickets" page and POST
-- /public/tickets/resend both obey it.
--
-- ON by default, so every existing event keeps today's behaviour; an
-- organizer turns it off on an event where they hand tickets out themselves
-- (a private wedding, a guest list they manage). Like allow_ticket_transfer,
-- changeable on a live event without a review: it alters no price or term.
--
-- Safe to run more than once.

alter table public.events
  add column if not exists allow_ticket_resend boolean not null default true;

comment on column public.events.allow_ticket_resend is
  'Buyers may have this event''s tickets emailed again (app Resend page, /public/tickets/resend). Default true.';
