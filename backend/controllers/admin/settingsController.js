const { supabase } = require('../../config/supabase');
const rules = require('../../services/eventRules');
const {
  describeFeeConfig, FEE_BEARER, PAYMENT_FEE_MODE, EVENT_FEE_COLUMNS, shapeEventFees,
} = require('../../utils/fees');
const { stripeCostModel } = require('../../services/feeService');
const { sendOk, sendFail } = require('../../utils/responseEnvelope');
const { writeAudit } = require('../../services/auditService');
const { EDITABLE_SETTINGS, SETTING_DEFAULTS, validateSetting } = require('../../utils/settingsSchema');
const logger = require('../../utils/logger');

/**
 * BRD §19 — the settings only an admin may touch.
 *
 * The commission, the tax and the payment fee are the admin's alone (BRD §05,
 * §06); an organizer who could set their own commission would set it to zero.
 * `eventRules.partitionPatch` already enforces that on the organizer's endpoint
 * — this is the other side of the same rule, and it deliberately reuses the
 * SAME map rather than keeping a second list that can drift.
 */

// ─── PATCH /admin/events/:eventId/fees ─────────────────────────────────────
async function updateEventFees(req, res, next) {
  try {
    // `reason` is the admin's note for the audit trail, not a fee field.
    const { reason, ...fields } = req.body || {};
    const { allowed, denied } = rules.partitionPatch(fields, { isAdmin: true });

    if (denied.length > 0) {
      return sendFail(res, {
        status: 400, error: 'VALIDATION_ERROR',
        message: `Not a fee setting: ${denied.join(', ')}.`,
        meta: { deniedFields: denied },
      });
    }
    // Only the money fields belong on this endpoint. Letting it write a title
    // would make "who changed the event?" unanswerable from the audit trail.
    const feeColumns = new Set(Object.values(rules.ADMIN_EDITABLE));
    const stray = Object.keys(allowed).filter((k) => !feeColumns.has(k));
    if (stray.length > 0) {
      return sendFail(res, {
        status: 400, error: 'VALIDATION_ERROR',
        message: `Use the event endpoint for: ${stray.join(', ')}.`,
      });
    }
    if (Object.keys(allowed).length === 0) {
      return sendFail(res, { status: 400, error: 'VALIDATION_ERROR', message: 'Nothing to update.' });
    }

    const { data: before } = await supabase
      .from('events')
      .select(`id, title, ${EVENT_FEE_COLUMNS}`)
      .eq('id', req.params.eventId)
      .maybeSingle();

    if (!before) {
      return sendFail(res, { status: 404, error: 'EVENT_NOT_FOUND', message: 'That event does not exist.' });
    }

    const { data, error } = await supabase
      .from('events')
      .update({ ...allowed, updated_at: new Date().toISOString() })
      .eq('id', req.params.eventId)
      .select(`id, currency, ${EVENT_FEE_COLUMNS}`)
      .single();

    if (error) throw new Error(error.message);

    // Both values recorded, not just the new one. "The commission is 3%" is not
    // the question anyone asks six months later; "who changed it from 1.5, and
    // when" is.
    await writeAudit(req, {
      action: 'event.fees_changed', targetType: 'event', targetId: req.params.eventId,
      payload: {
        reason: typeof reason === 'string' && reason.trim() ? reason.trim() : null,
        before: pick(before, Object.keys(allowed)),
        after: pick(data, Object.keys(allowed)),
      },
    });

    logger.warn({ eventId: req.params.eventId, by: req.user.id, changed: Object.keys(allowed) },
      'event fees changed by admin');

    // BRD §13 freezes the PRICE after a sale, not the rates — an admin can
    // still renegotiate a commission mid-event. Said out loud so nobody assumes
    // historical orders move: they carry their own snapshot.
    return sendOk(res, {
      ...shapeFees(data),
      note: 'Applies to tickets sold from now on. Orders already placed keep the rates they were sold at.',
    });
  } catch (err) { return next(err); }
}

// ─── GET /admin/events/:eventId/fees/preview ───────────────────────────────
/**
 * What a fee configuration actually earns, priced across a range.
 *
 * `describeFeeConfig` has existed since the money module was written and had no
 * way to be seen. An admin typing "2.9% + $0.30" has no way to know from those
 * numbers that a $20 ticket earns a different margin from a $200 one, or that
 * turning on a 13% tax quietly moves both — and the shortfall is systematic,
 * not occasional.
 */
async function previewFees(req, res, next) {
  try {
    const { data: event } = await supabase
      .from('events')
      .select(`id, title, currency, ${EVENT_FEE_COLUMNS}`)
      .eq('id', req.params.eventId)
      .maybeSingle();

    if (!event) {
      return sendFail(res, { status: 404, error: 'EVENT_NOT_FOUND', message: 'That event does not exist.' });
    }

    // Proposed values win, so the screen can preview an unsaved change. This is
    // the whole point: see what it does BEFORE saving it.
    const mode = req.query.paymentFeeMode || event.payment_fee_mode;
    const cfg = describeFeeConfig({
      mode: mode === 'manual' ? PAYMENT_FEE_MODE.MANUAL : PAYMENT_FEE_MODE.AUTO,
      paymentFeePct: num(req.query.paymentFeePct, event.payment_fee_pct),
      paymentFeeFixedCents: num(req.query.paymentFeeFixedCents, event.payment_fee_fixed_cents),
      commissionPct: num(req.query.commissionPct, event.commission_pct),
      commissionFixedCents: Math.max(0, Math.round(num(req.query.commissionFixedCents, event.commission_fixed_cents || 0))),
      commissionTaxPct: num(req.query.commissionTaxPct, event.commission_tax_pct),
      eventTaxPct: num(req.query.eventTaxPct, event.event_tax_pct),
      feeBearer: (req.query.feeBearer || event.fee_bearer) === 'organizer'
        ? FEE_BEARER.ORGANIZER : FEE_BEARER.BUYER,
      // Who pays the commission (2026-12-05): the organizer's choice, priced as set.
      commissionBearer: (req.query.commissionBearer || event.commission_bearer) === 'buyer'
        ? FEE_BEARER.BUYER : FEE_BEARER.ORGANIZER,
      stripe: await stripeCostModel(),
    });

    return sendOk(res, {
      currency: event.currency,
      mode: cfg.mode,
      feeBearer: cfg.feeBearer,
      commissionBearer: cfg.commissionBearer,
      // Painted red by the admin screen, in the row that causes it — rather
      // than discovered in a monthly total three weeks later.
      anyBelowCost: cfg.anyBelowCost,
      anyLossMaking: cfg.anyLossMaking,
      rows: cfg.rows,
    });
  } catch (err) { return next(err); }
}

// ─── GET/PATCH /admin/settings ─────────────────────────────────────────────
/**
 * Every editable key, whether or not it has ever been saved, with its default.
 *
 * This used to return only the rows that existed. On a database with none —
 * which is where live was after the platform reset — the page said "No settings
 * are exposed" and there was no way to create the one setting event creation
 * cannot work without.
 */
async function getSettings(req, res, next) {
  try {
    const { data, error } = await supabase.from('platform_settings').select('key, value, updated_at');
    if (error) throw new Error(error.message);
    const rows = new Map((data || []).map((r) => [r.key, r]));

    return sendOk(res, EDITABLE_SETTINGS.map((key) => ({
      key,
      value: rows.has(key) ? rows.get(key).value : null,
      isSet: rows.has(key),
      updatedAt: rows.get(key)?.updated_at || null,
      defaultValue: SETTING_DEFAULTS[key],
    })));
  } catch (err) { return next(err); }
}

/**
 * One setting, checked against its schema (utils/settingsSchema.js) before it
 * is stored. The API used to check only that a value existed, so a commission
 * of 150% or an empty market list was one save away from every new event.
 */
async function updateSettings(req, res, next) {
  try {
    const { key } = req.params;
    const checked = validateSetting(key, req.body.value);
    if (!checked.ok) {
      return sendFail(res, {
        status: 400, error: 'VALIDATION_ERROR',
        message: checked.errors.join(' '), meta: { errors: checked.errors },
      });
    }

    const { data: before, error: readError } = await supabase
      .from('platform_settings').select('value').eq('key', key).maybeSingle();
    if (readError) throw new Error(readError.message);

    if (before && stableJson(before.value) === stableJson(checked.value)) {
      return sendFail(res, {
        status: 400, error: 'VALIDATION_ERROR', message: 'That is already the saved value.',
      });
    }

    const { data, error } = await supabase
      .from('platform_settings')
      .upsert({ key, value: checked.value, updated_by: req.user.id, updated_at: new Date().toISOString() },
        { onConflict: 'key' })
      .select('key, value, updated_at')
      .single();
    if (error) throw new Error(error.message);

    const audited = await writeAudit(req, {
      action: 'settings.changed', targetType: 'platform_settings',
      payload: { key, before: before?.value ?? null, after: data.value, reason: req.body.reason || null },
    });

    logger.warn({ key, by: req.user.id }, 'platform settings changed');
    return sendOk(res, {
      key: data.key, value: data.value, isSet: true, updatedAt: data.updated_at,
      defaultValue: SETTING_DEFAULTS[key], audited,
    });
  } catch (err) { return next(err); }
}

/** JSONB reorders keys, so "unchanged" is compared with keys sorted. */
function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${stableJson(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

// ─── GET /admin/audit ──────────────────────────────────────────────────────
async function auditLog(req, res, next) {
  try {
    const { parsePagination, applyPagination, buildMeta } = require('../../middleware/pagination');
    const p = parsePagination(req, { sortable: ['created_at'], defaultSort: 'created_at' });

    let query = supabase
      .from('admin_audit')
      .select('id, action, target_type, target_id, payload, created_at, profiles ( email, full_name )',
        { count: 'exact' });

    if (req.query.action) query = query.eq('action', req.query.action);
    // Validated as ISO 8601 by the route.
    if (req.query.since) query = query.gte('created_at', req.query.since);
    if (req.query.until) query = query.lt('created_at', req.query.until);

    const { data, error, count } = await applyPagination(query, p);
    if (error) throw new Error(error.message);

    return sendOk(res, (data || []).map((r) => ({
      id: r.id,
      action: r.action,
      target: { type: r.target_type, id: r.target_id },
      actor: r.profiles ? { email: r.profiles.email, name: r.profiles.full_name } : null,
      payload: r.payload,
      at: r.created_at,
    })), { pagination: buildMeta(p, count) });
  } catch (err) { return next(err); }
}

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * POST /admin/audit/clear — CLEARING THE AUDIT LOG (owner, 2026-11-24).
 *
 * A super admin's, with a reason and the word CLEAR typed (the route checks
 * both). `scope: 'older'` removes entries older than `days`; `'all'` removes
 * everything. Two things are never removed, so a clearing cannot erase itself:
 *
 *   · earlier `audit.cleared` entries — the history of every clearing;
 *   · the new one, written right after, naming who cleared what, how many
 *     entries, up to when, and why.
 *
 * The console offers a CSV of what is about to go first; the API does not
 * keep one.
 * ─────────────────────────────────────────────────────────────────────────────
 */
async function clearAudit(req, res, next) {
  try {
    const scope = req.body.scope === 'older' ? 'older' : 'all';
    const days = scope === 'older' ? Number(req.body.days) : null;
    const before = scope === 'older' ? new Date(Date.now() - days * 86_400_000).toISOString() : new Date().toISOString();

    // Moderation entries (content.*) are not cleared: the database keeps them
    // for seven years (admin_audit_keep_moderation, 20270103090000), and one
    // of them in the range would refuse the whole delete.
    const { error, count } = await supabase.from('admin_audit').delete({ count: 'exact' })
      .neq('action', 'audit.cleared')
      .not('action', 'like', 'content.%')
      .lt('created_at', before);
    if (error) throw new Error(`audit clear failed: ${error.message}`);

    await writeAudit(req, {
      action: 'audit.cleared', targetType: 'admin_audit', targetId: null,
      payload: { deleted: count || 0, scope, olderThanDays: days, before, reason: String(req.body.reason).trim() },
    });
    return sendOk(res, { deleted: count || 0, scope, before });
  } catch (err) { return next(err); }
}

const num = (v, fallback) => (v === undefined || v === '' ? Number(fallback) : Number(v));
const pick = (obj, keys) => Object.fromEntries(keys.map((k) => [k, obj?.[k]]));

function shapeFees(e) {
  // The fees file's shape, so the admin and the organizer read the same fields.
  return { id: e.id, currency: e.currency, ...shapeEventFees(e) };
}

module.exports = { updateEventFees, previewFees, getSettings, updateSettings, auditLog, clearAudit };
