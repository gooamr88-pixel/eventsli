const logger = require('../utils/logger');

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * Outgoing email, via Brevo.
 *
 * Everything here is BEST-EFFORT and never throws into a caller. A ticket that
 * was issued, a payment that was taken, an invoice that was settled — none of
 * those may be rolled back because an email provider had a bad minute. The
 * failure is logged loudly and the transaction stands.
 *
 * That is a deliberate trade with a real cost: a buyer can hold a paid ticket
 * they were never sent. The mitigation is that the ticket is always retrievable
 * from the success page and the account, so email is a convenience rather than
 * the only delivery channel. It is not a queue with retries — when volume
 * justifies one, `send` is the single place to put it behind.
 * ─────────────────────────────────────────────────────────────────────────────
 */

const API = 'https://api.brevo.com/v3/smtp/email';

const configured = () => !!process.env.BREVO_API_KEY;

/**
 * What a log line may say about a message.
 *
 * The verification email's SUBJECT begins with its six-digit code, and these
 * lines used to log `{ to, subject }` whenever Brevo was unset or refused a
 * send — so anyone reading the logs held an address and a working code for it
 * (TECH-AUDIT-LOG T-021). The address is masked and every run of digits in the
 * subject is blanked; enough is left to tell which message failed.
 */
function loggable({ to, subject }) {
  const addr = String(to || '');
  const at = addr.indexOf('@');
  return {
    to: at > 0 ? `${addr.slice(0, Math.min(2, at))}•••${addr.slice(at)}` : (addr ? '•••' : null),
    subject: String(subject || '').replace(/[0-9]{3,}/g, '•••'),
  };
}

/**
 * @returns {Promise<{sent: boolean, reason?: string}>} — never rejects.
 */
async function send({ to, subject, html, replyTo }) {
  if (!configured()) {
    // Loud in development, where the usual reason is an unset key and the usual
    // symptom is silence.
    logger.warn(loggable({ to, subject }), 'email not sent: BREVO_API_KEY is not set');
    return { sent: false, reason: 'not_configured' };
  }
  if (!to) return { sent: false, reason: 'no_recipient' };

  try {
    const res = await fetch(API, {
      method: 'POST',
      headers: {
        'api-key': process.env.BREVO_API_KEY,
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify({
        sender: {
          email: process.env.BREVO_FROM_EMAIL,
          name: process.env.BREVO_FROM_NAME || 'Eventsli',
        },
        to: [{ email: to }],
        // Organizer events reply to the ORGANIZER, not to us. BRD §09 puts
        // refunds and event questions between them and the buyer; a reply that
        // lands in our inbox is one we have to forward and cannot answer.
        ...(replyTo ? { replyTo: { email: replyTo } } : {}),
        subject,
        htmlContent: html,
      }),
      signal: AbortSignal.timeout(10_000),
    });

    if (!res.ok) {
      const body = await res.text().catch(() => '');
      logger.error({ ...loggable({ to, subject }), status: res.status, body: body.slice(0, 300) },
        'email rejected by Brevo');
      return { sent: false, reason: `http_${res.status}` };
    }
    return { sent: true };
  } catch (err) {
    logger.error({ err: err.message, ...loggable({ to, subject }) }, 'email failed');
    return { sent: false, reason: 'network' };
  }
}

// ─── Templates ─────────────────────────────────────────────────────────────
/**
 * Every message is built from `emailTemplates` — one masthead, one footer, one
 * set of blocks. That file argues the email-HTML constraints at length; what
 * matters here is that no template writes its own markup any more, so the
 * identity cannot drift one email at a time.
 *
 * THREE THINGS EVERY MESSAGE NOW CARRIES that none of them did:
 *   · the logo and the name, so the sender is recognisable before it is read;
 *   · the EVENT — its date, its venue, its organizer — wherever the message is
 *     about one, because "Cruise Meeting" alone is not enough to act on;
 *   · a preheader, so the inbox preview line says something useful instead of
 *     scraping "Hi there".
 */
const T = require('./emailTemplates');

const { escapeHtml, money } = T;

/**
 * THE TICKETS — the most important email the platform sends.
 *
 * The seat used to be interpolated straight from `ticketService.shape()`,
 * where it is an OBJECT — so every buyer with an assigned seat was sent a
 * ticket reading "[object Object]". `T.seatLabel` is the fix and has a test.
 *
 * The QR images come from OUR domain, never a public QR generator: the token
 * in that URL is the credential that opens the door.
 */
/**
 * `forHolder` (2026-11-19): the copy a named ticket holder gets — only their
 * own tickets, no order total and no link to the whole order. `forHolder.from`
 * is the buyer's name, for "Ana booked this ticket for you".
 */
async function sendTickets({ to, buyerName, event, tickets, order, organizerEmail, accessToken, forHolder = null }) {
  const site = T.siteUrl();
  const one = tickets.length === 1;
  const when = T.whenText(event.starts_at ?? event.startsAt, event.timezone, { withZone: false });

  return send({
    to,
    replyTo: organizerEmail,
    subject: `Your ticket${one ? '' : 's'} — ${event.title}`,
    html: T.layout({
      title: one ? 'Your ticket' : `Your ${tickets.length} tickets`,
      // The date in the preview line, because that is what somebody scanning
      // an inbox a month later is looking for.
      preheader: when ? `${event.title} · ${when}` : event.title,
      reason: forHolder
        ? 'You are receiving this because a ticket on Eventsli was booked in your name. Keep it — the code in it is your entry.'
        : 'You are receiving this because you booked tickets on Eventsli. Keep it — it is how you get back to them.',
      body: `
        ${forHolder
    ? T.p(`Hi ${escapeHtml(buyerName || 'there')}, ${forHolder.from ? escapeHtml(forHolder.from) : 'someone'} booked ${one ? 'this ticket' : `these ${tickets.length} tickets`} for you.`)
    : T.p(`Hi ${escapeHtml(buyerName || 'there')}, here ${one ? 'is your ticket' : `are your ${tickets.length} tickets`}.`)}
        ${T.eventCard(event)}
        ${tickets.map((t, i) => T.ticketCard(t, {
    index: i, total: tickets.length, event, free: Number(order.buyer_total_cents) === 0,
  })).join('')}
        ${T.note('info', `
          <strong>At the door:</strong> show ${one ? 'this code' : 'these codes'} on your phone.
          Each one is scanned once. Turn your screen brightness up — it is read by a camera.`)}
        ${forHolder ? '' : T.facts([
    ['Paid', money(order.buyer_total_cents, order.currency)],
    [one ? 'Ticket' : 'Tickets', String(tickets.length)],
  ])}
        ${accessToken && site ? `
          ${T.p('Lost this email? Your tickets are always here:')}
          ${T.button(`${site}/t/${encodeURIComponent(accessToken)}`, 'Open my tickets')}
        ` : ''}
        ${organizerEmail ? T.p('Questions about the event itself? Reply to this email — it reaches the organizer.', { small: true, color: T.MUTED }) : ''}`,
    }),
  });
}

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * BRD §18 — THE COMMISSION INVOICE, from issue to settlement.
 *
 * Every link points at the event's own Commission page
 * (`/organizer/events/:id/commission`), where the receipt is uploaded. They
 * used to point at `/organizer/payouts`, which became a redirect to Payment
 * methods — a page with no invoice on it — so the button in every invoice
 * email led nowhere useful.
 *
 * Dates are on the EVENT's clock with the zone named: the gate shuts at that
 * moment at the venue. They were printed in UTC with no zone at all.
 *
 * `instructions` is the platform's own "how to pay us" text (the
 * `manual_invoice.payment_instructions` setting). The invoice number is the
 * payment reference, so a transfer can be matched to its invoice.
 * ─────────────────────────────────────────────────────────────────────────────
 */
function invoiceDue(invoice, event) {
  return T.whenText(invoice.due_at, event?.timezone || null) || 'soon';
}

function howToPay(invoice, instructions) {
  const steps = instructions
    ? `${T.p('<strong>How to pay</strong>')}
        ${T.note('info', escapeHtml(instructions).replace(/\r?\n/g, '<br>'))}`
    : T.p('Pay by bank transfer using the details Eventsli gave you.');
  return `${steps}
        ${T.p(`Use <strong>${escapeHtml(invoice.number)}</strong> as the payment reference, then
          upload the receipt on the event&rsquo;s Commission page.`)}`;
}

/** An invoice was raised — what is owed, by when, how to pay, and the consequence. */
async function sendInvoiceIssued({ to, organizerName, invoice, event, url, documentUrl = null, instructions }) {
  // The line items, when the invoice has them (20261123100000): sales covered,
  // commission, its tax, and anything carried over — adding up to the amount.
  const itemised = invoice.commission_cents !== null && invoice.commission_cents !== undefined;
  const lines = itemised ? [
    ['Sales covered', `${invoice.sales_count} sale${invoice.sales_count === 1 ? '' : 's'} · ${money(invoice.sales_gross_cents, invoice.currency)} paid by buyers`],
    ['Commission', money(invoice.commission_cents, invoice.currency)],
    ...(Number(invoice.commission_tax_cents) ? [['Tax on commission', money(invoice.commission_tax_cents, invoice.currency)]] : []),
    ...(Number(invoice.adjustment_cents) ? [[Number(invoice.adjustment_cents) < 0 ? 'Credit (earlier sales voided or refunded)' : 'Balance carried forward', money(invoice.adjustment_cents, invoice.currency)]] : []),
  ] : [['Sales covered', `${invoice.order_count} sale${invoice.order_count === 1 ? '' : 's'}`]];
  return send({
    to,
    subject: `Commission invoice ${invoice.number} — ${event.title}`,
    html: T.layout({
      title: 'Commission due',
      preheader: `${money(invoice.amount_cents, invoice.currency)} due ${invoiceDue(invoice, event)}`,
      reason: 'You are receiving this because you have an organizer account on Eventsli.',
      body: `
        ${T.p(`Hi ${escapeHtml(organizerName || 'there')},`)}
        ${T.p('Commission on the sales you recorded at the door for this event is now due. Card sales are not included — their commission was taken at checkout.')}
        ${T.eventCard(event)}
        ${T.facts([
    ['Invoice', invoice.number],
    ...lines,
    ['Total due', money(invoice.amount_cents, invoice.currency)],
    ['Due', invoiceDue(invoice, event)],
  ])}
        ${T.note('warning', `
          If it is not settled by the due date, <strong>ticket scanning for this event is switched
          off</strong> until it is. Your account and your other events are not affected.`)}
        ${howToPay(invoice, instructions)}
        ${documentUrl ? T.button(documentUrl, 'View or download the invoice') : (url ? T.button(url, 'Open the invoice') : '')}`,
    }),
  });
}

/** What is still to pay: the balance when part has been paid, else the amount. */
function stillOwed(invoice) {
  const balance = invoice.balance_cents ?? (Number(invoice.amount_cents) - Number(invoice.paid_cents || 0) - Number(invoice.written_off_cents || 0) - Number(invoice.credited_cents || 0));
  return money(Number.isFinite(balance) ? balance : invoice.amount_cents, invoice.currency);
}

/**
 * Sent once, when an invoice falls due. What it says about the door is what
 * the door is actually doing (`gate`, from scanner_is_locked): switched off;
 * still on for a grace period; or unaffected, because an admin keeps this
 * event open or enforcement is off for the platform. Saying "scanning
 * disabled" about an open gate sends an organizer into a panic for nothing.
 *
 * `receiptSent`: a receipt is waiting for review — they are told that, not
 * asked to upload it again.
 */
async function sendInvoiceOverdue({ to, organizerName, invoice, event, url, instructions, receiptSent = false, gate = { locked: true } }) {
  const shut = Boolean(gate?.locked);
  const locksAt = !shut && gate?.locks_at ? T.whenText(gate.locks_at, event?.timezone || null) : null;
  const door = shut
    ? T.note('danger', `
          Invoice <strong>${escapeHtml(invoice.number)}</strong> — <strong>${escapeHtml(stillOwed(invoice))}</strong>
          to pay — is past its due date, so ticket scanning for this event is <strong>now switched off</strong>.`)
    : locksAt
      ? T.note('warning', `
          Invoice <strong>${escapeHtml(invoice.number)}</strong> — <strong>${escapeHtml(stillOwed(invoice))}</strong>
          to pay — is past its due date. If it is not settled, ticket scanning for this event switches off
          <strong>${escapeHtml(locksAt)}</strong>.`)
      : T.note('warning', `
          Invoice <strong>${escapeHtml(invoice.number)}</strong> — <strong>${escapeHtml(stillOwed(invoice))}</strong>
          to pay — is past its due date. Scanning for this event is not affected, but the balance is still owed.`);
  return send({
    to,
    subject: shut ? `Scanning disabled — ${event.title}` : `Invoice overdue — ${invoice.number}`,
    html: T.layout({
      title: shut ? 'Scanning is switched off' : 'Your invoice is overdue',
      preheader: receiptSent
        ? `Invoice ${invoice.number} is past due. We are still checking your receipt.`
        : `Invoice ${invoice.number} is past due.${shut ? ' Settle it to resume scanning.' : ''}`,
      reason: 'You are receiving this because you have an organizer account on Eventsli.',
      body: `
        ${T.p(`Hi ${escapeHtml(organizerName || 'there')},`)}
        ${door}
        ${T.eventCard(event)}
        ${receiptSent
    ? `${T.p(`We have your receipt and are checking it now${shut ? '. Scanning resumes on its own as soon as we confirm the transfer' : ''} — there is nothing more to send.`)}
        ${url ? T.button(url, 'See the invoice') : ''}`
    : `${howToPay(invoice, instructions)}
        ${shut ? T.p('Scanning resumes on its own as soon as we confirm the transfer.') : ''}
        ${url ? T.button(url, 'Upload my receipt') : ''}`}`,
    }),
  });
}

/** A reminder before the due date — sent once by the hourly job, or by an admin. */
async function sendInvoiceReminder({ to, organizerName, invoice, event, url, instructions, gateAffected = true }) {
  return send({
    to,
    subject: `Reminder: ${invoice.number} is due ${invoiceDue(invoice, event)}`,
    html: T.layout({
      title: 'Commission due soon',
      preheader: `${stillOwed(invoice)} due ${invoiceDue(invoice, event)}.`,
      reason: 'You are receiving this because you have an organizer account on Eventsli.',
      body: `
        ${T.p(`Hi ${escapeHtml(organizerName || 'there')},`)}
        ${T.p(`A reminder that invoice <strong>${escapeHtml(invoice.number)}</strong> is due
          <strong>${escapeHtml(invoiceDue(invoice, event))}</strong>.`)}
        ${T.eventCard(event)}
        ${T.facts([
    ['Invoice', invoice.number],
    ['To pay', stillOwed(invoice)],
    ['Due', invoiceDue(invoice, event)],
  ])}
        ${gateAffected ? T.note('warning', 'If it is not settled by then, <strong>ticket scanning for this event switches off</strong> until it is.') : ''}
        ${howToPay(invoice, instructions)}
        ${url ? T.button(url, 'Open the invoice') : ''}`,
    }),
  });
}

/**
 * Every other change an admin makes to an invoice that the organizer must
 * hear about — a rejected receipt, a payment received, a new due date, a
 * waiver, a void, a reopening. One layout; the caller supplies the words.
 *
 *   tone   'info' | 'warning' | 'danger' — the colour of the reason box
 *   reason the admin's words, shown as they wrote them
 */
async function sendInvoiceUpdate({
  to, organizerName, invoice, event, url, subject, title, lead, reason = null, reasonLabel = 'Reason',
  tone = 'info', facts = [], buttonLabel = 'Open the invoice', instructions = null,
}) {
  return send({
    to,
    subject,
    html: T.layout({
      title,
      preheader: `${invoice.number} — ${event.title}`,
      reason: 'You are receiving this because you have an organizer account on Eventsli.',
      body: `
        ${T.p(`Hi ${escapeHtml(organizerName || 'there')},`)}
        ${T.p(lead)}
        ${reason ? T.note(tone, `<strong>${escapeHtml(reasonLabel)}:</strong> ${escapeHtml(reason).replace(/\r?\n/g, '<br>')}`) : ''}
        ${T.eventCard(event)}
        ${T.facts([['Invoice', invoice.number], ...facts])}
        ${instructions !== null ? howToPay(invoice, instructions) : ''}
        ${url ? T.button(url, buttonLabel) : ''}`,
    }),
  });
}

/**
 * An admin changed whether scanning works for an event. Sent when the gate
 * actually changed state: closed by Eventsli, or reopened by Eventsli.
 */
async function sendGateChanged({ to, organizerName, event, url, opened, reason, until = null }) {
  const untilText = until ? T.whenText(until, event?.timezone || null) : null;
  return send({
    to,
    subject: opened ? `Scanning is on — ${event.title}` : `Scanning switched off by Eventsli — ${event.title}`,
    html: T.layout({
      title: opened ? 'Scanning is on' : 'Scanning is switched off',
      preheader: opened ? `Eventsli switched scanning back on for ${event.title}.` : `Eventsli switched off scanning for ${event.title}.`,
      reason: 'You are receiving this because you have an organizer account on Eventsli.',
      body: `
        ${T.p(`Hi ${escapeHtml(organizerName || 'there')},`)}
        ${opened
    ? T.p(`Eventsli has switched ticket scanning <strong>on</strong> for this event${untilText ? ` until <strong>${escapeHtml(untilText)}</strong>` : ''}.`)
    : T.note('danger', `Eventsli has switched ticket scanning <strong>off</strong> for this event${untilText ? ` until <strong>${escapeHtml(untilText)}</strong>` : ''}. Nobody can be checked in until it is back on.`)}
        ${reason ? T.note('info', `<strong>Why:</strong> ${escapeHtml(reason)}`) : ''}
        ${T.eventCard(event)}
        ${T.p('Questions? Reply to this email.', { small: true, color: T.MUTED })}
        ${url ? T.button(url, 'Open the event') : ''}`,
    }),
  });
}

/**
 * The money was seen and the invoice is closed. What it says about the door
 * depends on the door: `gateOpen` is the gate as it stands after settling
 * (another overdue invoice or an admin lock can still hold it shut), and
 * `wasOverdue` is whether scanning had actually been off.
 */
async function sendInvoiceSettled({ to, organizerName, invoice, event, url, gateOpen = true, wasOverdue = false }) {
  const door = !gateOpen
    ? T.note('warning', 'Scanning for this event is <strong>still off</strong>: something else is outstanding. The Commission page shows what.')
    : wasOverdue
      ? T.p('<strong>Scanning for this event is on again.</strong>')
      : '';
  return send({
    to,
    subject: `Payment confirmed — ${invoice.number}`,
    html: T.layout({
      title: 'Payment confirmed',
      preheader: `Invoice ${invoice.number} for ${event.title} is settled.`,
      reason: 'You are receiving this because you have an organizer account on Eventsli.',
      body: `
        ${T.p(`Hi ${escapeHtml(organizerName || 'there')},`)}
        ${T.p('We have confirmed your transfer. Thank you.')}
        ${door}
        ${T.eventCard(event)}
        ${T.facts([
    ['Invoice', invoice.number],
    ['Amount', money(invoice.amount_cents, invoice.currency)],
    ['Status', 'Settled'],
  ])}
        ${url ? T.button(url, 'See your invoices') : ''}`,
    }),
  });
}

/**
 * A door phone with no signal let in guests the server would have refused
 * (doorConflictNotice.js). Sent while the event is on, so the team can act.
 */
async function sendDoorConflicts({ to, organizerName, event, device, guests, more = 0, url }) {
  const n = guests.length + more;
  const rows = guests.map((g) => `
        <li style="margin:0 0 10px">
          <strong>${escapeHtml(g.who)}</strong><br>
          ${escapeHtml(g.what)}${g.at ? `<br><span style="color:${T.MUTED}">Let in ${escapeHtml(g.at)}</span>` : ''}
        </li>`).join('');
  return send({
    to,
    subject: `Door alert: ${n} guest${n === 1 ? '' : 's'} let in offline who shouldn’t have been — ${event.title}`,
    html: T.layout({
      title: 'Check your door',
      preheader: `A check-in phone without signal let in ${n} guest${n === 1 ? '' : 's'} the server would have refused.`,
      reason: 'You are receiving this because you have an organizer account on Eventsli.',
      body: `
        ${T.p(`Hi ${escapeHtml(organizerName || 'there')},`)}
        ${T.note('danger', `A check-in phone${device ? ` (<strong>${escapeHtml(device)}</strong>)` : ''} lost its signal and let in <strong>${n} guest${n === 1 ? '' : 's'}</strong> from its saved list. When it reconnected, the server found that ${n === 1 ? 'this ticket' : 'these tickets'} should not have got in.`)}
        <ul style="padding-left:18px;margin:0 0 16px">${rows}</ul>
        ${more ? T.p(`And ${more} more on the door list.`, { small: true }) : ''}
        ${T.p('Your door team may want to find them. Every one is marked “Needs a look” on the event’s attendee list.')}
        ${T.p('To keep this rare: keep check-in phones online where you can. Each one picks up cancellations within 15 seconds whenever it has signal.', { small: true, color: T.MUTED })}
        ${T.eventCard(event)}
        ${url ? T.button(url, 'Open the door list') : ''}`,
    }),
  });
}

/**
 * An organizer uploaded a receipt. Nothing reopens on the claim — an admin has
 * to look at it — and nothing used to tell an admin there was anything to look
 * at, so a receipt could wait unseen while the gate stayed shut.
 */
async function sendInvoiceReceiptToAdmins({ to, organizerName, invoice, event, adminUrl, proofUrl, overdue = false }) {
  return send({
    to,
    subject: `${overdue ? 'Gate shut — ' : ''}Receipt to check — ${invoice.number}`,
    html: T.layout({
      title: 'A commission receipt is waiting',
      preheader: `${organizerName || 'An organizer'} sent a receipt for ${money(invoice.amount_cents, invoice.currency)}.`,
      reason: 'You are receiving this because you are an Eventsli administrator.',
      body: `
        ${T.p(`<strong>${escapeHtml(organizerName || 'An organizer')}</strong> says they have paid invoice
          <strong>${escapeHtml(invoice.number)}</strong> and sent a receipt.`)}
        ${overdue ? T.note('danger', 'This invoice is overdue, so <strong>scanning for the event is off</strong> until it is settled.') : ''}
        ${T.eventCard({ ...event, organizerName })}
        ${T.facts([
    ['Invoice', invoice.number],
    ['Amount', money(invoice.amount_cents, invoice.currency)],
    ['Due', invoiceDue(invoice, event)],
  ])}
        ${proofUrl ? T.p(`Receipt: <a href="${escapeHtml(proofUrl)}">${escapeHtml(proofUrl)}</a>`, { small: true }) : ''}
        ${T.p('Check the money has arrived before settling — the receipt is the organizer&rsquo;s word, not ours.', { small: true, color: T.MUTED })}
        ${adminUrl ? T.button(adminUrl, 'Open commission invoices') : ''}`,
    }),
  });
}

/**
 * BRD §16 — a rejection the organizer can act on, with the admin's reason in
 * their own words. `wasLive`: the event had already been published (events
 * publish straight away unless the platform requires review first), so it has
 * been taken off Eventsli rather than held back.
 */
async function sendEventRejected({ to, organizerName, event, reason, wasLive = false }) {
  const site = T.siteUrl();
  return send({
    to,
    subject: wasLive ? `Taken down for changes — ${event.title}` : `Changes needed — ${event.title}`,
    html: T.layout({
      title: wasLive ? 'Your event was taken down for changes' : 'Changes needed before publishing',
      preheader: wasLive ? 'An Eventsli admin reviewed it. Here is why, and what to do next.' : 'One change and it can go back for review.',
      reason: 'You are receiving this because you published an event on Eventsli.',
      body: `
        ${T.p(`Hi ${escapeHtml(organizerName || 'there')},`)}
        ${T.p(wasLive
          ? 'An Eventsli admin reviewed your event and has taken it off the site until it is changed. Their reason:'
          : 'Your event was reviewed and needs a change before it can go on sale:')}
        ${T.quote(reason)}
        ${T.eventCard(event)}
        ${wasLive ? T.note('info', 'Tickets already sold stay valid. Nobody can buy new ones while the event is down.') : ''}
        ${T.p('Make the change in your dashboard and publish it again.')}
        ${site && event.id ? T.button(`${site}/organizer/events/${event.id}`, 'Open my event') : ''}
        ${T.p('Questions about this decision? Reply to this email or contact the Eventsli team.', { small: true, color: T.MUTED })}`,
    }),
  });
}

/**
 * A coming-soon event's request to open ticket sales was declined. Unlike a
 * rejection, nothing came down: the teaser stays live and nothing was on sale.
 */
async function sendLaunchDeclined({ to, organizerName, event, reason }) {
  const site = T.siteUrl();
  return send({
    to,
    subject: `Ticket sales not opened yet — ${event.title}`,
    html: T.layout({
      title: 'Changes needed before ticket sales open',
      preheader: 'Your coming-soon page is still live. Here is what to change.',
      reason: 'You are receiving this because you published an event on Eventsli.',
      body: `
        ${T.p(`Hi ${escapeHtml(organizerName || 'there')},`)}
        ${T.p('An Eventsli admin reviewed your request to open ticket sales and asked for a change first:')}
        ${T.quote(reason)}
        ${T.eventCard({ ...event, comingSoon: true })}
        ${T.note('info', 'Your coming-soon page is still live, and everyone on its notify list is still waiting to hear from you.')}
        ${T.p('Make the change in your dashboard and open ticket sales again.')}
        ${site && event.id ? T.button(`${site}/organizer/events/${event.id}`, 'Open my event') : ''}`,
    }),
  });
}

/**
 * The organizer's change to a live event was reviewed (2026-11-24,
 * eventChangeRequests.js): approved — it is live now — or declined, with the
 * admin's reason. `changes` are the field names, as the organizer saw them.
 */
async function sendEventChangeReviewed({ to, organizerName, event, outcome, note = null, changes = [] }) {
  const site = T.siteUrl();
  const approved = outcome === 'approved';
  const list = changes.length ? changes.map((c) => escapeHtml(c)).join(', ') : 'your changes';
  return send({
    to,
    subject: approved ? `Your changes are live — ${event.title}` : `Changes not approved — ${event.title}`,
    html: T.layout({
      title: approved ? 'Your changes are live' : 'Your changes were not approved',
      preheader: approved
        ? 'Eventsli reviewed the changes to your event and they are now on your event page.'
        : 'Eventsli reviewed the changes to your event. Your event is still on sale as it was.',
      reason: 'You are receiving this because you changed an event you sell on Eventsli.',
      body: `
        ${T.p(`Hi ${escapeHtml(organizerName || 'there')},`)}
        ${approved
    ? T.p(`An Eventsli admin approved your changes (${list}). They are on your event page now.`)
    : T.p(`An Eventsli admin reviewed your changes (${list}) and did not approve them:`)}
        ${note ? T.quote(note) : ''}
        ${T.eventCard(event)}
        ${approved ? '' : T.note('info', 'Your event is still on sale exactly as it was. You can make a new change from your dashboard.')}
        ${site && event.id ? T.button(`${site}/organizer/events/${event.id}/details`, 'Open my event') : ''}`,
    }),
  });
}

/**
 * To somebody who asked to be told: the coming-soon event they signed up for
 * is on sale. Sent ONCE (services/comingSoonService.js), and the only email
 * that address ever gets from the list.
 */
async function sendComingSoonOnSale({ to, event }) {
  const site = T.siteUrl();
  const url = site && event.slug ? `${site}/e/${encodeURIComponent(event.slug)}` : null;
  return send({
    to,
    subject: `Tickets are on sale — ${event.title}`,
    html: T.layout({
      title: 'Tickets are on sale',
      preheader: `You asked us to tell you when ${event.title} went on sale. It just did.`,
      reason: 'You are receiving this one-time email because you asked Eventsli to tell you when tickets for this event went on sale. You will not get any more emails about it.',
      body: `
        ${T.p(`You asked us to let you know — tickets for <strong>${escapeHtml(event.title)}</strong> are on sale now.`)}
        ${T.eventCard(event)}
        ${url ? T.button(url, 'Get tickets') : ''}`,
    }),
  });
}

/** An admin pulled a live event from view (reversible). The reason is the admin's. */
async function sendEventSuspended({ to, organizerName, event, reason }) {
  const site = T.siteUrl();
  return send({
    to,
    subject: `Suspended — ${event.title}`,
    html: T.layout({
      title: 'Your event has been suspended',
      preheader: 'It is off Eventsli for now. Here is why.',
      reason: 'You are receiving this because you published an event on Eventsli.',
      body: `
        ${T.p(`Hi ${escapeHtml(organizerName || 'there')},`)}
        ${T.p('An Eventsli admin has suspended your event. It is not visible on Eventsli and nobody can buy tickets for it. Their reason:')}
        ${T.quote(reason)}
        ${T.eventCard(event)}
        ${T.note('info', 'This is not a cancellation: tickets already sold stay valid, and Eventsli can put the event back.')}
        ${site && event.id ? T.button(`${site}/organizer/events/${event.id}`, 'Open my event') : ''}
        ${T.p('Questions about this decision? Reply to this email or contact the Eventsli team.', { small: true, color: T.MUTED })}`,
    }),
  });
}

/** An admin cancelled the event outright (BRD §17) — terminal. */
async function sendEventCancelledByAdmin({ to, organizerName, event, reason }) {
  return send({
    to,
    subject: `Cancelled by Eventsli — ${event.title}`,
    html: T.layout({
      title: 'Your event has been cancelled',
      preheader: 'An Eventsli admin cancelled it. Here is why.',
      reason: 'You are receiving this because you published an event on Eventsli.',
      body: `
        ${T.p(`Hi ${escapeHtml(organizerName || 'there')},`)}
        ${T.p('An Eventsli admin has cancelled your event and removed it from Eventsli. Their reason:')}
        ${T.quote(reason)}
        ${T.eventCard(event)}
        ${T.note('warning', 'Its tickets no longer admit anyone at the door. Any refunds to buyers are arranged between you and them.')}
        ${T.p('Questions about this decision? Reply to this email or contact the Eventsli team.', { small: true, color: T.MUTED })}`,
    }),
  });
}

/** A suspended event is back on Eventsli. */
async function sendEventRestored({ to, organizerName, event, url }) {
  return send({
    to,
    subject: `Back online — ${event.title}`,
    html: T.layout({
      title: 'Your event is back on Eventsli',
      preheader: 'The suspension has been lifted.',
      reason: 'You are receiving this because you published an event on Eventsli.',
      body: `
        ${T.p(`Hi ${escapeHtml(organizerName || 'there')},`)}
        ${T.p('An Eventsli admin has lifted the suspension. Your event is visible again and tickets are on sale.')}
        ${T.eventCard(event)}
        ${url ? T.button(url, 'View my event page') : ''}`,
    }),
  });
}

/**
 * To every admin: a new event just went live without waiting for review, and
 * here is where to look at it. Review now happens after publishing.
 */
async function sendEventPublishedToAdmins({ to, event, organizerName, adminUrl, publicUrl }) {
  return send({
    to,
    subject: `New event live — ${event.title}`,
    html: T.layout({
      title: 'A new event was just published',
      preheader: `${organizerName || 'An organizer'} published ${event.title}. Review it when you can.`,
      reason: 'You are receiving this because you are an Eventsli administrator.',
      body: `
        ${T.p(`<strong>${escapeHtml(organizerName || 'An organizer')}</strong> published a new ${event.comingSoon ? 'coming-soon page (no tickets on sale yet)' : event.listingType === 'display_only' ? 'listing' : 'ticketed event'}. It is live on Eventsli now.`)}
        ${T.eventCard({ ...event, organizerName })}
        ${adminUrl ? T.button(adminUrl, 'Review it in the admin console') : ''}
        ${T.p(`If something is wrong, <strong>Reject</strong> takes it down and emails the organizer your reason; <strong>Suspend</strong> and <strong>Cancel</strong> do the same.${publicUrl ? ` Public page: <a href="${escapeHtml(publicUrl)}">${escapeHtml(publicUrl)}</a>` : ''}`, { small: true, color: T.MUTED })}`,
    }),
  });
}

/**
 * A listing posted from the attendee app is waiting for review (2026-12-05).
 * App listings never go live without an admin.
 */
async function sendAppListingForReview({ to, event, organizerName, adminUrl }) {
  return send({
    to,
    subject: `Listing to review — ${event.title}`,
    html: T.layout({
      title: 'A listing from the app is waiting for review',
      preheader: `${organizerName || 'Someone'} posted ${event.title} from the Eventsli app. It goes live once approved.`,
      reason: 'You are receiving this because you are an Eventsli administrator.',
      body: `
        ${T.p(`<strong>${escapeHtml(organizerName || 'Someone')}</strong> posted an event from the Eventsli app. It is a listing only (no tickets) and it is <strong>not live</strong>: it waits in the approval queue until someone approves it.`)}
        ${T.eventCard({ ...event, organizerName })}
        ${adminUrl ? T.button(adminUrl, 'Review it in the admin console') : ''}
        ${T.p('The content check found nothing. <strong>Approve</strong> puts it live; <strong>Reject</strong> emails the host your reason.', { small: true, color: T.MUTED })}`,
    }),
  });
}

/**
 * Something other than the content rule needs an admin (2026-12-05): the spam
 * check held an event, a host asked to turn a listing into a ticketed event,
 * or a trusted host's app listing went live without waiting. One template;
 * `kind` picks the words.
 */
const REVIEW_NOTICES = Object.freeze({
  spam: {
    subject: 'Spam check needed',
    title: 'An event was held by the spam check',
    intro: (who) => `<strong>${who}</strong> submitted an event that looks like spam to the automatic check. It is <strong>not live</strong>; it waits in the approval queue.`,
    after: '<strong>Approve</strong> if it is genuine. <strong>Reject</strong> emails the organizer your reason.',
  },
  conversion: {
    subject: 'Ticket sales to review',
    title: 'A listing wants to sell tickets',
    intro: (who) => `<strong>${who}</strong> turned a free listing into a ticketed event. The listing stays live as it is; the ticketed version is <strong>not live</strong> until someone approves it. Approving it replaces the listing.`,
    after: 'Check the tickets, prices and payment set-up as for any new ticketed event. <strong>Reject</strong> keeps the listing as it is.',
  },
  app_listing: {
    subject: 'Listing to review',
    title: 'A listing from the app is waiting for review',
    intro: (who) => `<strong>${who}</strong> posted an event from the Eventsli app. It is a listing only (no tickets) and it is <strong>not live</strong>: it waits in the approval queue until someone approves it.`,
    after: '<strong>Approve</strong> puts it live; <strong>Reject</strong> emails the host your reason.',
  },
  app_listing_live: {
    subject: 'Listing went live',
    title: 'A trusted host’s listing went live',
    intro: (who) => `<strong>${who}</strong> is a trusted host, so their listing from the Eventsli app went <strong>live straight away</strong> (the content and spam checks found nothing). Look it over when you can.`,
    after: 'If it should not be up, suspend it from the admin console. To make every app listing wait again, turn off “Trusted hosts’ clean app listings go live without waiting” in Settings.',
  },
});

async function sendReviewNotice({ to, kind, event, organizerName, adminUrl, notes = [] }) {
  const words = REVIEW_NOTICES[kind] || REVIEW_NOTICES.app_listing;
  const who = escapeHtml(organizerName || 'An organizer');
  const items = notes.slice(0, 12).map((f) => `&bull; ${escapeHtml(f)}`).join('<br>');
  return send({
    to,
    subject: `${words.subject} — ${event.title}`,
    html: T.layout({
      title: words.title,
      preheader: `${organizerName || 'An organizer'} — ${event.title}.`,
      reason: 'You are receiving this because you are an Eventsli administrator.',
      body: `
        ${T.p(words.intro(who))}
        ${T.eventCard({ ...event, organizerName })}
        ${items ? T.note('warning', `<strong>What to look at</strong><br>${items}`) : ''}
        ${adminUrl ? T.button(adminUrl, 'Open it in the admin console') : ''}
        ${T.p(words.after, { small: true, color: T.MUTED })}`,
    }),
  });
}

/**
 * The content rule (2026-12-04) held a new event for a person. Lists what was
 * found so the admin can judge it from the email.
 */
async function sendEventHeldForContent({ to, event, organizerName, adminUrl, findings = [] }) {
  const items = findings.slice(0, 12).map((f) => `&bull; ${escapeHtml(f)}`).join('<br>');
  return send({
    to,
    subject: `Content check needed — ${event.title}`,
    html: T.layout({
      title: 'An event is waiting for a content check',
      preheader: `${organizerName || 'An organizer'} submitted ${event.title}. It was held because something may break the content rule.`,
      reason: 'You are receiving this because you are an Eventsli administrator.',
      body: `
        ${T.p(`<strong>${escapeHtml(organizerName || 'An organizer')}</strong> submitted an event that may break the content rule (no events built around alcohol, gambling, adult content or drugs). It is <strong>not live</strong>; it waits in the approval queue.`)}
        ${T.eventCard({ ...event, organizerName })}
        ${items ? T.note('warning', `<strong>What the check found</strong><br>${items}`) : ''}
        ${adminUrl ? T.button(adminUrl, 'Review it in the admin console') : ''}
        ${T.p('<strong>Approve</strong> if it is fine (the same findings will not hold it again). <strong>Reject</strong> emails the organizer your reason.', { small: true, color: T.MUTED })}`,
    }),
  });
}

/** The event is live — approved by an admin, or (`direct`) published straight away. */
async function sendEventApproved({ to, organizerName, event, url, direct = false }) {
  // A coming-soon teaser is live but sells nothing until its sales open.
  const teaser = event.comingSoon === true;
  const sells = event.listingType !== 'display_only' && !teaser;
  return send({
    to,
    subject: `${event.title} is live`,
    html: T.layout({
      title: 'Your event is live',
      preheader: `${event.title} is now on Eventsli${sells ? ' and on sale' : ''}.`,
      reason: 'You are receiving this because you published an event on Eventsli.',
      body: `
        ${T.p(`Hi ${escapeHtml(organizerName || 'there')},`)}
        ${T.p(teaser
          ? `Your coming-soon page ${direct ? 'is published' : 'has been approved'}. People can find it on Eventsli now and ask to be told when tickets go on sale. When the details are ready, open ticket sales from your dashboard.`
          : `Your event ${direct ? 'is published' : 'has been approved'} and is now ${sells ? 'on sale' : 'listed on Eventsli'}. Here is what people will see:`)}
        ${direct ? T.p('Eventsli reviews new events after they go live. If anything needs to change, we will email you with the reason.', { small: true, color: T.MUTED }) : ''}
        ${T.eventCard(event)}
        ${url ? T.button(url, 'View my event page') : ''}
        ${T.p('Share that link anywhere — the QR codes and social cards for it are in Share &amp; QR in your dashboard.', { small: true, color: T.MUTED })}`,
    }),
  });
}

/**
 * A GUEST BOOKED AS SOMEONE'S GUEST (2026-11-23, the owner: "the guest says
 * 'I come from the groom', and the groom receives an email"). To the host the
 * buyer named at checkout: who booked, how many tickets, their running total,
 * and their own guest-list link. Never the buyer's email, phone or payment.
 */
async function sendGuestBooked({ to, hostName, event, guestName, tickets, pending = false, totals, listUrl, replyTo = null }) {
  const one = tickets === 1;
  const who = guestName || 'A guest';
  return send({
    to,
    replyTo,
    subject: `${who} is coming to ${event.title} as your guest`,
    html: T.layout({
      title: 'A guest of yours booked',
      preheader: `${who} · ${tickets} ticket${one ? '' : 's'} · ${event.title}`,
      reason: `You are receiving this because the organizer of ${escapeHtml(event.title)} listed you as a host, and a guest chose you at checkout.`,
      body: `
        ${T.p(`Hi ${escapeHtml(hostName || 'there')},`)}
        ${T.p(`<b>${escapeHtml(who)}</b> booked <b>${tickets} ticket${one ? '' : 's'}</b> and said they are coming as your guest.${pending ? ' Their payment to the organizer is still to come.' : ''}`)}
        ${T.eventCard(event)}
        ${T.facts([
          ['Your guests so far', `${totals.orders} booking${totals.orders === 1 ? '' : 's'}`],
          ['Tickets', String(totals.tickets)],
        ])}
        ${listUrl ? T.button(listUrl, 'See your guest list') : ''}
        ${T.p('The link is private to you. The organizer can turn these emails off or give you a new link at any time.', { small: true, color: T.MUTED })}`,
    }),
  });
}

/**
 * A SALE, TO THE ORGANIZER (2026-11-23, the owner: "the organizer must get an
 * email when tickets are bought — professionally"). services/saleNoticeService.js.
 *
 * The subject says what happened and how much ("New order · 2 tickets ·
 * CA$90.00 — Gala"); the body leads with the buyer (the organizer's own
 * customer), then every ticket with its type and seat, the money (paid, any
 * discount, what the organizer keeps), whose guest they are, and the event's
 * running totals. Reply-To is the buyer, so the organizer can answer them
 * straight from their inbox. Never a ticket code.
 */
async function sendSaleToOrganizer({ to, organizerName, sale }) {
  const { event, buyer, lines, currency } = sale;
  const m = (cents) => money(cents, currency);
  const n = sale.tickets;
  const tix = `${n} ticket${n === 1 ? '' : 's'}`;
  const what = sale.free ? 'New booking' : sale.pending ? 'New reservation' : 'New order';
  const when = T.whenText(sale.at, event.timezone);
  const lineRows = lines.map((l) => {
    const seats = l.seats.length ? ` — ${l.seats.slice(0, 8).join(', ')}${l.seats.length > 8 ? `, +${l.seats.length - 8} more` : ''}` : '';
    const extras = l.addons.length ? ` · with ${l.addons.join(', ')}` : '';
    return [`${l.name} × ${l.count}`, `${seats.replace(/^ — /, '')}${extras}`.trim() || ' '];
  });
  const progress = sale.progress;
  const soldLine = progress.capacity ? `${progress.sold} of ${progress.capacity} sold` : `${progress.sold} sold`;

  return send({
    to,
    replyTo: buyer.email || undefined,
    subject: `${what} · ${tix}${sale.free ? '' : ` · ${m(sale.paidCents)}`} — ${event.title}`,
    html: T.layout({
      title: `${what}: ${tix}`,
      preheader: `${buyer.name} · ${tix}${sale.free ? ' · free' : ` · ${m(sale.paidCents)}`} · ${event.title}`,
      reason: `You are receiving this because you sell tickets on Eventsli and sale emails are on for every order. Change this in Organization › Sale emails.`,
      body: `
        ${T.p(`Hi ${escapeHtml(organizerName || 'there')},`)}
        ${T.p(`<b>${escapeHtml(buyer.name)}</b> ${sale.free ? 'booked' : sale.pending ? 'reserved' : 'bought'} <b>${tix}</b> for <b>${escapeHtml(event.title)}</b>${when ? ` · ${escapeHtml(when)}` : ''}.${sale.pending ? ' Their payment to you is still to come.' : ''}`)}
        ${T.facts([
          ['Buyer', buyer.name],
          ['Email', buyer.email],
          ['Phone', buyer.phone],
          ['Guest of', sale.guestOf],
        ])}
        ${T.facts(lineRows)}
        ${T.facts([
          ['Paid', sale.free ? 'Free' : m(sale.paidCents)],
          ['Discount', sale.discountCents > 0 ? `−${m(sale.discountCents)}${sale.promo ? ` (code ${sale.promo})` : ''}` : null],
          ['You keep', sale.free ? null : m(sale.netCents)],
          ['Payment', sale.free ? 'No payment needed' : sale.channel === 'stripe' ? 'Card' : 'Paid to you directly'],
        ])}
        ${T.p(`<b>So far:</b> ${progress.orders} order${progress.orders === 1 ? '' : 's'} · ${escapeHtml(soldLine)}${progress.gross.map((g) => ` · ${escapeHtml(money(g.cents, g.currency))} in sales`).join('')}`, { small: true })}
        ${T.button(sale.url, 'View orders')}
        ${T.p('Reply to this email to write to the buyer.', { small: true, color: T.MUTED })}`,
    }),
  });
}

/** The daily summary of sales, to the organizer (2026-11-23). */
async function sendSalesDigest({ to, organizerName, events, since, until, timeZone }) {
  const orders = events.reduce((n, e) => n + e.orders, 0);
  const tickets = events.reduce((n, e) => n + e.tickets, 0);
  const day = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'long', month: 'long', day: 'numeric' }).format(new Date(until));
  const cards = events.map((e) => `
    ${T.p(`<b>${escapeHtml(e.event.title)}</b>`)}
    ${T.facts([
      ['Orders', String(e.orders)],
      ['Tickets', String(e.tickets)],
      ...e.money.flatMap((x) => [['Paid', money(x.paidCents, x.currency)], ['You keep', money(x.netCents, x.currency)]]),
    ])}
    ${T.p(`<a href="${escapeHtml(e.url)}" style="color:${T.BRAND};font-weight:600">View orders for this event</a>`, { small: true })}`).join('');
  return send({
    to,
    subject: `Your sales: ${tickets} ticket${tickets === 1 ? '' : 's'} across ${events.length} event${events.length === 1 ? '' : 's'} — ${day}`,
    html: T.layout({
      title: 'Your daily sales',
      preheader: `${orders} order${orders === 1 ? '' : 's'} · ${tickets} ticket${tickets === 1 ? '' : 's'} since your last summary`,
      reason: 'You are receiving this because you chose a daily summary of your sales. Change this in Organization › Sale emails.',
      body: `
        ${T.p(`Hi ${escapeHtml(organizerName || 'there')}, here is what sold since your last summary (${escapeHtml(T.whenText(since, timeZone) || '')}).`)}
        ${T.facts([['Orders', String(orders)], ['Tickets', String(tickets)]])}
        ${cards}`,
    }),
  });
}

/** BRD §10 — both parties are told when a ticket changes hands. */
async function sendTicketTransferred({ to, event, direction, counterparty }) {
  const isSender = direction === 'sent';
  const site = T.siteUrl();
  return send({
    to,
    subject: `Ticket ${isSender ? 'transferred' : 'received'} — ${event.title}`,
    html: T.layout({
      title: isSender ? 'Ticket transferred' : 'A ticket was sent to you',
      preheader: isSender
        ? `It now belongs to ${counterparty || 'someone else'} and no longer works for you.`
        : `You have a ticket for ${event.title}.`,
      reason: 'You are receiving this because a ticket linked to your email address changed hands.',
      body: `
        ${T.p(isSender
    ? `Your ticket was transferred to <strong>${escapeHtml(counterparty || 'someone else')}</strong>. It no longer admits you.`
    : 'You have been given a ticket. It is yours now and is in your account.')}
        ${T.eventCard(event)}
        ${!isSender && site ? T.button(`${site}/account/tickets`, 'Open my tickets') : ''}
        ${T.note('info', 'A ticket can only be passed on once, so this one cannot be transferred again.')}`,
    }),
  });
}

/**
 * Activating an account.
 *
 * The LINK is the main path — one tap from the inbox, and it signs them in.
 * The six digits stay underneath for somebody who signed up on a laptop and
 * opened the email on a phone, where the link would sign in the wrong device.
 *
 * The code is still the subject's first word: a phone notification shows the
 * subject, and somebody switching back from their mail app should not have to
 * open the message.
 */
async function sendVerificationCode({ to, name, code, minutes, link, linkHours }) {
  const spaced = `${code.slice(0, 3)} ${code.slice(3)}`;
  return send({
    to,
    subject: `${code} is your Eventsli code — or tap to activate`,
    html: T.layout({
      title: 'Activate your Eventsli account',
      preheader: `Your code is ${spaced}. It expires in ${Number(minutes) || 10} minutes.`,
      reason: 'You are receiving this because someone used this address to sign up for Eventsli.',
      body: `
        ${T.p(`Hi ${escapeHtml(name || 'there')},`)}
        ${T.p('You are one step away. Activate your account to get started:')}
        ${link ? T.button(link, 'Activate my account') : ''}
        ${link ? T.p(`The button works for ${Number(linkHours) || 48} hours. If it does not open, paste this into your browser:<br><span style="word-break:break-all;color:${T.MUTED}">${escapeHtml(link)}</span>`, { small: true, color: T.MUTED }) : ''}
        ${T.p('Or enter this code on the sign-up screen:')}
        <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;margin:0 0 18px">
          <tr><td align="center" style="padding:16px;background-color:${T.SUNKEN};border:1px solid ${T.LINE};border-radius:12px">
            <span style="font-family:${T.MONO};font-size:30px;font-weight:700;letter-spacing:8px;color:${T.INK}">${escapeHtml(spaced)}</span>
          </td></tr>
        </table>
        ${T.p(`The code expires in ${Number(minutes) || 10} minutes. If you did not create an Eventsli account, ignore this email — nothing happens unless you use it.`, { small: true, color: T.MUTED })}`,
    }),
  });
}

/**
 * An organizer asked for an event to be cancelled (BRD §17). Sent to every
 * super admin, because the decision is theirs; the console is the record.
 */
async function sendCancellationRequested({ to, organizerName, event, reason, url }) {
  return send({
    to,
    subject: `Cancellation requested — ${event.title}`,
    html: T.layout({
      title: 'An organizer wants to cancel an event',
      preheader: `${organizerName || 'An organizer'} asked to cancel ${event.title}.`,
      reason: 'You are receiving this because you are an Eventsli administrator.',
      body: `
        ${T.p(`<strong>${escapeHtml(organizerName || 'An organizer')}</strong> asked Eventsli to cancel this event. Their reason:`)}
        ${T.quote(reason)}
        ${T.eventCard(event)}
        ${url ? T.button(url, 'Review the request') : ''}`,
    }),
  });
}

/** The super admin's answer, told to the organizer who asked. */
async function sendCancellationDecided({ to, organizerName, event, approved, note: decisionNote }) {
  return send({
    to,
    subject: `${approved ? 'Cancelled' : 'Cancellation not approved'} — ${event.title}`,
    html: T.layout({
      title: approved ? 'Your event has been cancelled' : 'Your cancellation request was not approved',
      preheader: approved
        ? 'Sales have stopped and the gate is closed.'
        : 'The event stays as it was.',
      reason: 'You are receiving this because you asked Eventsli to cancel one of your events.',
      body: `
        ${T.p(`Hi ${escapeHtml(organizerName || 'there')},`)}
        ${approved
    ? T.note('danger', 'Eventsli approved your request. <strong>Ticket sales have stopped and the gate is closed.</strong> Tickets already sold are kept as a record for the people who bought them.')
    : T.p('Eventsli reviewed your request and did not approve it. The event stays exactly as it was.')}
        ${T.eventCard(event)}
        ${decisionNote ? T.quote(decisionNote) : ''}`,
    }),
  });
}

/**
 * Added to an event's door team.
 *
 * Says exactly what they can do — scan this one event — and where to go, so
 * the email is the instructions rather than a notification to go and find some.
 */
async function sendDoorTeamAdded({ to, name, eventTitle, organizerName, startsAt, timezone, gateUrl }) {
  return send({
    to,
    subject: `You can scan tickets for ${eventTitle}`,
    html: T.layout({
      title: 'You are on the door team',
      preheader: `${organizerName || 'The organizer'} added you to the door team for ${eventTitle}.`,
      reason: 'You are receiving this because an organizer added your email address to an event’s door team.',
      body: `
        ${T.p(`Hi ${escapeHtml(name || 'there')},`)}
        ${T.p(`<strong>${escapeHtml(organizerName || 'The organizer')}</strong> added you to the door team. You can scan tickets for this event with your own Eventsli account.`)}
        ${T.eventCard({ title: eventTitle, startsAt, timezone, organizerName })}
        ${T.button(gateUrl, 'Open the scanner')}
        ${T.note('info', `
          On the phone or tablet you will scan with, open the link, choose <strong>My account</strong>
          and pick this event. You can scan and undo a scan <strong>for this event only</strong> —
          nothing else about your account changes.`)}`,
    }),
  });
}

// ─── Offline checkout (phase 2) ─────────────────────────────────────────────
/** Instructions text, kept as the organizer wrote it, line breaks and all. */
const instructionsHtml = (text) => escapeHtml(String(text || '')).replace(/\n/g, '<br>');

/**
 * The buyer reserved and chose to pay the organizer. Everything needed to pay
 * is in this one email: amount, how, the reference to quote, and the deadline
 * after which the seats go back on sale.
 */
async function sendOfflineReserved({ to, buyerName, event, organizerName, payment, url }) {
  const due = T.whenText(payment.due_at, event.timezone);
  return send({
    to,
    subject: `How to pay for ${event.title} — reference ${payment.reference_code}`,
    html: T.layout({
      title: 'Your seats are reserved',
      preheader: `Pay ${money(payment.amount_cents, payment.currency)} to ${organizerName || 'the organizer'} by ${due}`,
      reason: 'You are receiving this because you reserved tickets on Eventsli.',
      body: `
        ${T.p(`Hi ${escapeHtml(buyerName || 'there')},`)}
        ${T.p(`Your tickets are held until <strong>${escapeHtml(due)}</strong>. Pay ${escapeHtml(organizerName || 'the organizer')} directly using the details below. Your tickets are issued as soon as they confirm the payment.`)}
        ${T.eventCard(event)}
        ${T.facts([
    ['Amount', money(payment.amount_cents, payment.currency)],
    ['Reference', payment.reference_code],
    ['Pay by', due],
    ['Method', payment.method?.label || ''],
  ])}
        ${T.note('info', `<strong>How to pay</strong><br>${instructionsHtml(payment.method?.instructions)}<br><br>Put <strong>${escapeHtml(payment.reference_code)}</strong> in the payment note so the organizer can match it.`)}
        ${payment.proof_required || payment.method?.require_proof ? T.p('<strong>The organizer requires a receipt.</strong> After paying, open the link below and upload a photo or screenshot of it.') : ''}
        ${T.note('warning', 'If the payment is not confirmed by the deadline, the reservation ends and the seats go back on sale. Eventsli never takes this payment — it goes to the organizer.')}
        ${url ? T.button(url, 'See payment details') : ''}`,
    }),
  });
}

/** The organizer has a reservation waiting on payment. */
async function sendOfflineReservedToOrganizer({ to, organizerName, event, payment, buyerName, url }) {
  return send({
    to,
    subject: `Reservation awaiting payment — ${payment.reference_code} — ${event.title}`,
    html: T.layout({
      title: 'A buyer will pay you directly',
      preheader: `${money(payment.amount_cents, payment.currency)} expected, reference ${payment.reference_code}`,
      reason: 'You are receiving this because you have an organizer account on Eventsli.',
      body: `
        ${T.p(`Hi ${escapeHtml(organizerName || 'there')},`)}
        ${T.p(`${escapeHtml(buyerName || 'A buyer')} reserved tickets and will pay you by <strong>${escapeHtml(payment.method?.label || 'your payment method')}</strong>.`)}
        ${T.eventCard(event)}
        ${T.facts([
    ['Expected', money(payment.amount_cents, payment.currency)],
    ['Reference', payment.reference_code],
    ['Deadline', T.whenText(payment.due_at, event.timezone)],
  ])}
        ${T.p('When the money arrives, open the event and mark this reservation paid — that issues the tickets. If it does not arrive by the deadline, the seats are released automatically.')}
        ${url ? T.button(url, 'Open offline payments') : ''}`,
    }),
  });
}

/** The buyer pressed "I've sent the payment" (2026-11-24): go and check, then mark it paid. */
async function sendOfflineBuyerSent({ to, organizerName, event, payment, buyerName, withReceipt, url }) {
  return send({
    to,
    subject: `Payment sent — check for ${payment.reference_code} — ${event.title}`,
    html: T.layout({
      title: 'A buyer says they paid you',
      preheader: `${money(payment.amount_cents, payment.currency)} by ${payment.method?.label || 'your payment method'}, reference ${payment.reference_code}`,
      reason: 'You are receiving this because you have an organizer account on Eventsli.',
      body: `
        ${T.p(`Hi ${escapeHtml(organizerName || 'there')},`)}
        ${T.p(`${escapeHtml(buyerName || 'A buyer')} says they sent the payment by <strong>${escapeHtml(payment.method?.label || 'your payment method')}</strong>${withReceipt ? ' and uploaded a receipt' : ''}.`)}
        ${T.eventCard(event)}
        ${T.facts([
    ['Amount', money(payment.amount_cents, payment.currency)],
    ['Reference', payment.reference_code],
    ['Deadline', T.whenText(payment.due_at, event.timezone)],
  ])}
        ${T.p('Check that the money arrived, then mark this reservation paid — that issues the tickets. Until you do, the buyer has no tickets.')}
        ${url ? T.button(url, 'Open offline payments') : ''}`,
    }),
  });
}

/** The organizer cancelled an unpaid reservation. */
async function sendOfflineCancelled({ to, buyerName, event, payment, reason }) {
  return send({
    to,
    subject: `Reservation ${payment.reference_code} cancelled — ${event.title}`,
    html: T.layout({
      title: 'Your reservation was cancelled',
      preheader: `Reference ${payment.reference_code}`,
      reason: 'You are receiving this because you reserved tickets on Eventsli.',
      body: `
        ${T.p(`Hi ${escapeHtml(buyerName || 'there')},`)}
        ${T.p('The organizer cancelled your unpaid reservation, and the seats were released. If you already sent a payment, contact the organizer to get it back.')}
        ${T.eventCard(event)}
        ${reason ? T.note('info', `Their note: ${escapeHtml(reason)}`) : ''}`,
    }),
  });
}

/**
 * A ticket holder wrote to the organizer from their ticket page (2026-11-18).
 * Sent with the BUYER as reply-to, so the organizer simply replies; neither
 * side's address is shown to the other until the organizer chooses to answer.
 * The words are the buyer's own and are escaped, line breaks kept.
 */
async function sendOrganizerMessage({ to, organizerName, event = {}, senderName, senderEmail, body, orderRef }) {
  const words = escapeHtml(String(body || '')).replace(/\r?\n/g, '<br>');
  const who = senderName ? escapeHtml(senderName) : 'A ticket holder';
  return send({
    to,
    replyTo: senderEmail,
    subject: `Message from a ticket holder — ${event.title || 'your event'}`,
    html: T.layout({
      title: 'A message from a ticket holder',
      preheader: `${senderName || 'A ticket holder'} wrote to you about ${event.title || 'your event'}.`,
      reason: 'You are receiving this because somebody holding a ticket to your event used "Message the organizer" on their Eventsli ticket. Reply to this email to answer them directly.',
      body: `
        ${T.p(`Hi ${escapeHtml(organizerName || 'there')}, <strong>${who}</strong> holds a ticket to your event and sent you this message:`)}
        ${T.note('info', `<span style="color:${T.INK}">${words}</span>`)}
        ${T.facts([['Event', event.title], ['From', senderName], ['Reply to', senderEmail], ['Order', orderRef]])}
        ${T.p('Just reply to this email — your answer goes straight to them.', { small: true, color: T.MUTED })}`,
    }),
  });
}

module.exports = {
  sendOfflineReserved,
  sendDoorConflicts,
  sendOfflineReservedToOrganizer,
  sendOfflineBuyerSent,
  sendOfflineCancelled,
  loggable,
  configured,
  send,
  escapeHtml,
  sendTickets,
  sendInvoiceIssued,
  sendInvoiceOverdue,
  sendInvoiceSettled,
  sendInvoiceReceiptToAdmins,
  sendInvoiceReminder,
  sendInvoiceUpdate,
  sendGateChanged,
  sendEventRejected,
  sendLaunchDeclined,
  sendEventChangeReviewed,
  sendComingSoonOnSale,
  sendEventApproved,
  sendEventSuspended,
  sendEventCancelledByAdmin,
  sendEventRestored,
  sendEventPublishedToAdmins,
  sendEventHeldForContent,
  sendAppListingForReview,
  sendReviewNotice,
  sendTicketTransferred,
  sendGuestBooked,
  sendSaleToOrganizer,
  sendSalesDigest,
  sendVerificationCode,
  sendCancellationRequested,
  sendCancellationDecided,
  sendDoorTeamAdded,
  sendOrganizerMessage,
};
