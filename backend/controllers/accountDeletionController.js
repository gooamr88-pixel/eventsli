const { supabase } = require('../config/supabase');
const sessions = require('../services/sessionService');
const rbac = require('../services/rbacService');
const verify = require('../services/accountDeletionVerify');
const { sendOk, sendFail } = require('../utils/responseEnvelope');
const logger = require('../utils/logger');
const { refusalFor, shapeCheck, maskEmail } = require('../utils/accountDeletion');

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * Delete my account (2026-12-04) — Apple App Review 5.1.1(v).
 *
 *   GET    /me/account-deletion         what deleting would do, and how this
 *                                       account can prove it is theirs
 *   POST   /me/account-deletion/code    email a 6-digit code (any account;
 *                                       the only way for a Google-only one)
 *   POST   /me/account-deletion/verify  { password } or { code } → a 10-minute
 *                                       verification token for THIS session
 *   DELETE /me                          { confirm: 'DELETE', keepTickets,
 *                                         verificationToken } — does it
 *
 * A signed-in session alone cannot delete an account: DELETE /me refuses
 * without a verification token issued to that same session. Everything is
 * scoped by `req.user` from the session — never an id from the request. The
 * deletion itself is one database transaction (delete_user_account).
 * ─────────────────────────────────────────────────────────────────────────────
 */

const VERIFY_FAIL = {
  // 400, not 401: the app reads any 401 on a signed-in call as "your session
  // ended" and signs the phone out.
  WRONG_PASSWORD: { status: 400, message: 'That password is not right.' },
  NO_PASSWORD: { status: 400, message: 'This account signs in with Google and has no password. Use an emailed code instead.' },
  INVALID_CODE: { status: 400, message: 'That code is not right.' },
  CODE_EXPIRED: { status: 410, message: 'That code has expired or was used up. Ask for a new one.' },
};

async function check(req, res, next) {
  try {
    const [{ data, error }, { data: profile, error: pErr }] = await Promise.all([
      supabase.rpc('account_deletion_check', { p_user: req.user.id }),
      supabase.from('profiles').select('password_hash').eq('id', req.user.id).maybeSingle(),
    ]);
    if (error) throw new Error(`account deletion check failed: ${error.message}`);
    if (pErr) throw new Error(`account deletion check failed: ${pErr.message}`);
    return sendOk(res, {
      ...shapeCheck(data),
      // Which proof to ask for first. Only the fact, never the hash.
      verification: {
        hasPassword: Boolean(profile?.password_hash),
        codeTo: maskEmail(req.user.email),
        tokenMinutes: verify.TOKEN_TTL_MINUTES,
      },
    });
  } catch (err) { return next(err); }
}

async function sendCode(req, res, next) {
  try {
    const { sendAccountDeletionCode } = require('../services/accountDeletionEmails');
    const result = await verify.sendCode({
      user: { id: req.user.id, email: req.user.email, fullName: req.user.access?.fullName },
      send: sendAccountDeletionCode,
    });
    if (!result.sent && result.reason === 'cooldown') {
      return sendFail(res, { status: 429, error: 'CODE_COOLDOWN', message: 'A code was sent less than a minute ago. Check your email, or wait a moment and ask again.' });
    }
    if (!result.sent) {
      return sendFail(res, { status: 503, error: 'EMAIL_NOT_SENT', message: 'We could not send the code just now. Try again in a moment.' });
    }
    return sendOk(res, { sent: true, to: maskEmail(req.user.email) });
  } catch (err) { return next(err); }
}

async function verifyOwnership(req, res, next) {
  try {
    const result = typeof req.body.password === 'string'
      ? await verify.checkPassword(req.user.id, req.body.password)
      : await verify.checkCode(req.user.id, req.body.code);
    if (!result.ok) {
      const f = VERIFY_FAIL[result.error] || VERIFY_FAIL.INVALID_CODE;
      return sendFail(res, {
        status: f.status, error: result.error || 'INVALID_CODE', message: f.message,
        ...(Number.isFinite(result.remaining) ? { meta: { remaining: result.remaining } } : {}),
      });
    }
    logger.info({ userId: req.user.id, method: typeof req.body.password === 'string' ? 'password' : 'code' }, 'account deletion: ownership verified');
    return sendOk(res, {
      verificationToken: verify.issueToken({ userId: req.user.id, sessionId: req.user.jti }),
      expiresInMinutes: verify.TOKEN_TTL_MINUTES,
    });
  } catch (err) { return next(err); }
}

async function remove(req, res, next) {
  const userId = req.user.id;
  try {
    if (!verify.tokenValid(req.body.verificationToken, { userId, sessionId: req.user.jti })) {
      return sendFail(res, {
        status: 403, error: 'VERIFICATION_REQUIRED',
        message: 'Confirm it is you first, with your password or an emailed code. Confirmations last 10 minutes.',
      });
    }

    const { data, error } = await supabase.rpc('delete_user_account', {
      p_user: userId,
      // A real JSON true only (the route checks it): having tickets is a
      // decision the person makes on the confirm screen, never a default.
      p_allow_upcoming: req.body.keepTickets === true,
    });

    if (error) {
      const refusal = refusalFor(error);
      if (!refusal) throw new Error(`account deletion failed: ${error.message}`);
      // The upcoming-tickets refusal carries the numbers, so the client can
      // show them and ask again without a second round trip.
      let meta;
      if (refusal.error === 'HAS_UPCOMING_TICKETS') {
        const { data: row } = await supabase.rpc('account_deletion_check', { p_user: userId });
        meta = { check: shapeCheck(row) };
      }
      return sendFail(res, { ...refusal, ...(meta ? { meta } : {}) });
    }

    // Every session is already revoked in the database; this worker's cached
    // access goes too, and the browser's cookie with it.
    rbac.invalidate(userId);
    sessions.clearCookie(res);
    logger.info({ userId, ordersKept: data?.ordersKept, upcomingTickets: data?.upcomingTickets }, 'account deleted by its owner');

    return sendOk(res, {
      deleted: true,
      signedOut: true,
      ordersKept: Number(data?.ordersKept) || 0,
      upcomingTickets: Number(data?.upcomingTickets) || 0,
    });
  } catch (err) { return next(err); }
}

module.exports = { check, sendCode, verifyOwnership, remove };
