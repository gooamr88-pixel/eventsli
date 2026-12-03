/**
 * ─────────────────────────────────────────────────────────────────────────────
 * Account deletion by its owner (2026-12-04) — Apple App Review 5.1.1(v).
 *
 * The database does the work in one transaction (delete_user_account,
 * migration 20270102090000). This module is the part with no I/O: what the
 * confirm screen says, and how a refusal from the database becomes an answer.
 *
 * The app and the website both show `DELETES` and `KEEPS` exactly as sent
 * here, so the words the person agrees to are the words the function enacts.
 * Change one, change the other.
 * ─────────────────────────────────────────────────────────────────────────────
 */

/** The word typed (or the button's value) that confirms. Not a secret — a speed bump. */
const CONFIRM_WORD = 'DELETE';

const DELETES = [
  'Your account’s name, phone number and password',
  'Your sign-in: every phone and browser is signed out',
  'Saved events, your notification inbox and push notifications',
  'Private-event passes and "notify me" sign-ups',
  'Text message (SMS) permissions — they are withdrawn',
];

const KEEPS = [
  'Orders, tickets and payment records, with the name, email and phone used at checkout — organizers and tax law need them',
  'Tickets you already bought stay valid; use the copies in your email',
  'Records of the terms you accepted, and messages you sent to organizers or the VIP team',
];

const BLOCKERS = {
  STAFF_ACCOUNT: {
    status: 409,
    message: 'This is an Eventsli team account. Ask another admin to remove it.',
  },
  ORGANIZER_ACCOUNT: {
    status: 409,
    message: 'This account runs an organizer profile, with sales and payouts attached. Contact support to close it.',
  },
  PARTNER_OWNER: {
    status: 409,
    message: 'You own a sponsor or vendor company here. Hand it to another team member or contact support first.',
  },
};

const UPCOMING = {
  status: 409,
  error: 'HAS_UPCOMING_TICKETS',
  message: 'You have tickets for upcoming events. They stay valid after your account is deleted — confirm that you want to go ahead.',
};

const GONE = { status: 404, error: 'ACCOUNT_GONE', message: 'This account has already been deleted.' };

const CODES = ['ACCOUNT_GONE', 'HAS_UPCOMING_TICKETS', ...Object.keys(BLOCKERS)];

/**
 * The database's refusal, as an answer. `null` when it is not one of ours —
 * the caller lets that through as a 500, since it is a fault, not a "no".
 */
function refusalFor(err) {
  const text = String(err?.message || '');
  const code = CODES.find((c) => new RegExp(`(^|[^A-Z_])${c}([^A-Z_]|$)`).test(text));
  if (!code) return null;
  if (code === 'ACCOUNT_GONE') return { ...GONE };
  if (code === 'HAS_UPCOMING_TICKETS') return { ...UPCOMING };
  return { status: BLOCKERS[code].status, error: code, message: BLOCKERS[code].message };
}

const count = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.floor(Number(v)) : 0);

/** account_deletion_check's row, as the confirm screen reads it. */
function shapeCheck(row) {
  if (!row || row.exists === false) {
    return { canDelete: false, blocker: 'ACCOUNT_GONE', blockerMessage: GONE.message, upcomingTickets: 0, upcomingEvents: 0, paidOrders: 0, confirmWord: CONFIRM_WORD, deletes: DELETES, keeps: KEEPS };
  }
  const blocker = BLOCKERS[row.blocker] ? row.blocker : null;
  return {
    canDelete: !blocker,
    blocker,
    blockerMessage: blocker ? BLOCKERS[blocker].message : null,
    upcomingTickets: count(row.upcomingTickets),
    upcomingEvents: count(row.upcomingEvents),
    paidOrders: count(row.paidOrders),
    confirmWord: CONFIRM_WORD,
    deletes: DELETES,
    keeps: KEEPS,
  };
}

/** The typed confirmation: the word, any case, surrounding spaces forgiven. */
function confirmed(value) {
  return typeof value === 'string' && value.trim().toUpperCase() === CONFIRM_WORD;
}

/**
 * A deleted account's address: `erased-<uuid>@erased.invalid`, written by
 * delete_user_account and by scripts/erase-account.js. Admin screens read
 * "deleted" from it, so they are right before and after the migration that
 * adds profiles.deleted_at, and for accounts erased by the script.
 */
const ERASED_EMAIL = /^erased-[0-9a-f-]{36}@erased\.invalid$/i;
const ERASED_LIKE = 'erased-%@erased.invalid';
const isErasedEmail = (email) => ERASED_EMAIL.test(String(email || ''));

/** "fa••••••@gmail.com": enough to recognise, not enough to read. */
function maskEmail(addr) {
  const m = String(addr || '').trim().match(/^([^@\s]+)@([^@\s]+\.[^@\s]+)$/);
  if (!m) return null;
  const [, local, domain] = m;
  const shown = local.slice(0, Math.min(2, local.length));
  return `${shown}${'•'.repeat(Math.max(2, local.length - shown.length))}@${domain}`;
}

module.exports = {
  CONFIRM_WORD, DELETES, KEEPS, BLOCKERS, refusalFor, shapeCheck, confirmed,
  ERASED_LIKE, isErasedEmail, maskEmail,
};
