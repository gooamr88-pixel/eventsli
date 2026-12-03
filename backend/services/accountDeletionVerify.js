const crypto = require('node:crypto');
const jwt = require('jsonwebtoken');
const { supabase } = require('../config/supabase');
const { verifyPassword } = require('../utils/crypto');
const codes = require('./emailCodes');
const logger = require('../utils/logger');

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * Proving it is you, before an account is deleted (2026-12-04, owner: "a
 * signed-in session alone must not authorize permanent deletion").
 *
 *   password   accounts that have one: the current password, checked as at
 *              sign-in.
 *   code       any account, and the only way for a Google-only one (no
 *              password): 6 digits emailed to the account's address. 10
 *              minutes, 5 tries, one live code at a time, one email a minute.
 *              Only an HMAC is stored, keyed apart from the sign-up codes so
 *              one can never be used as the other.
 *
 * Either gives a VERIFICATION TOKEN: a 10-minute JWT naming this account and
 * THIS session (its jti). DELETE /me refuses without it, so a session lifted
 * from another device cannot delete the account, and a token cannot be
 * carried to another session.
 * ─────────────────────────────────────────────────────────────────────────────
 */

const TOKEN_TYPE = 'account_delete';
const TOKEN_TTL_MINUTES = 10;

function hashCode(userId, code, secret = process.env.JWT_SECRET) {
  if (!secret) throw new Error('JWT_SECRET is required to hash deletion codes');
  return crypto.createHmac('sha256', secret).update(`account-deletion:${userId}:${code}`).digest('hex');
}

function issueToken({ userId, sessionId }) {
  return jwt.sign({ typ: TOKEN_TYPE, uid: userId, sid: sessionId || null }, process.env.JWT_SECRET, {
    algorithm: 'HS256', expiresIn: `${TOKEN_TTL_MINUTES}m`,
  });
}

/**
 * True only for an unexpired token of this type, for this account, from this
 * session. A session token (no `typ`) or any other token is refused.
 */
function tokenValid(token, { userId, sessionId }) {
  if (!token || typeof token !== 'string') return false;
  let claims;
  try {
    claims = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
  } catch {
    return false;
  }
  return claims?.typ === TOKEN_TYPE
    && claims.uid === userId
    && Boolean(sessionId) && claims.sid === sessionId;
}

/** `{ ok }` or `{ ok: false, error: 'NO_PASSWORD' | 'WRONG_PASSWORD' }`. */
async function checkPassword(userId, password) {
  const { data, error } = await supabase.from('profiles').select('password_hash').eq('id', userId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data?.password_hash) return { ok: false, error: 'NO_PASSWORD' };
  const { ok } = await verifyPassword(String(password || ''), data.password_hash);
  return ok ? { ok: true } : { ok: false, error: 'WRONG_PASSWORD' };
}

/**
 * Emails a fresh code and spends any earlier one. `{ sent, reason? }`; never
 * throws — the caller says "we could not send it" rather than failing.
 */
async function sendCode({ user, send }) {
  try {
    const { data: latest } = await supabase.from('account_deletion_codes')
      .select('created_at').eq('user_id', user.id)
      .order('created_at', { ascending: false }).limit(1).maybeSingle();
    if (latest && Date.now() - new Date(latest.created_at).getTime() < codes.RESEND_COOLDOWN_SECONDS * 1000) {
      return { sent: false, reason: 'cooldown' };
    }

    await supabase.from('account_deletion_codes')
      .update({ consumed_at: new Date().toISOString() })
      .eq('user_id', user.id).is('consumed_at', null);

    const code = codes.generateCode();
    const { error } = await supabase.from('account_deletion_codes').insert({
      user_id: user.id,
      code_hash: hashCode(user.id, code),
      expires_at: new Date(Date.now() + codes.TTL_MINUTES * 60_000).toISOString(),
    });
    if (error) {
      logger.error({ err: error.message, userId: user.id }, 'could not store an account deletion code');
      return { sent: false, reason: 'store_failed' };
    }
    const result = await send({ to: user.email, name: user.fullName, code, minutes: codes.TTL_MINUTES });
    return { sent: Boolean(result?.sent), reason: result?.reason };
  } catch (err) {
    logger.error({ err: err.message, userId: user?.id }, 'account deletion code not sent');
    return { sent: false, reason: 'error' };
  }
}

/** `{ ok }` or `{ ok: false, error: 'INVALID_CODE' | 'CODE_EXPIRED', remaining? }`. */
async function checkCode(userId, code) {
  const clean = codes.normaliseCode(code);
  if (!clean) return { ok: false, error: 'INVALID_CODE' };
  const { data, error } = await supabase.rpc('verify_account_deletion_code', {
    p_user: userId, p_code_hash: hashCode(userId, clean), p_max_attempts: codes.MAX_ATTEMPTS,
  });
  if (error) throw new Error(error.message);
  if (!data?.ok) return { ok: false, error: data?.error || 'INVALID_CODE', remaining: data?.remaining };
  return { ok: true };
}

module.exports = {
  TOKEN_TYPE, TOKEN_TTL_MINUTES, hashCode, issueToken, tokenValid, checkPassword, sendCode, checkCode,
};
