const crypto = require('node:crypto');
const zlib = require('node:zlib');
const { supabase } = require('../config/supabase');
const { line } = require('../utils/csv');
const { zip } = require('../utils/zip');
const logger = require('../utils/logger');

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * EVERY LOG ON THE PLATFORM: DOWNLOAD, ARCHIVE, DELETE (owner, 2026-11-29).
 *
 * The rules — which table, what may go and when — live in the database
 * (log_spec(), migration 20261224090000), so nothing here can widen them.
 * This file names each log for people and moves the bytes:
 *
 *   download   streams CSV or JSON for a date range; "everything" is a ZIP
 *   archive    reads the entries, writes ONE gzip JSON Lines file per 20,000,
 *              and hands it to log_archive(), which deletes exactly those
 *              entries in the same transaction — or nothing at all
 *   delete     log_delete(): for good, never for a protected log
 *   rules      "archive entries older than N days" — run daily by the scheduler
 *
 * Every action is written to the audit log by the controller (logs.*), and
 * those entries are never archived or deleted by this system.
 * ─────────────────────────────────────────────────────────────────────────────
 */

const DAY = 86_400_000;
const CHUNK = 20_000;             // entries per archive file
const DOWNLOAD_MAX = 1_000_000;   // entries in one download
const ALL_MAX = 1_000_000;        // entries in the "everything" ZIP

const LOGS = Object.freeze({
  admin_audit: {
    label: 'Admin activity', group: 'Admin & security',
    description: 'Every action an admin took: approvals, fee changes, bans, settings, refunds.',
  },
  sessions: {
    label: 'Sign-ins', group: 'Admin & security',
    description: 'Each sign-in, its device and when it ended. Only ended sign-ins can be removed.',
  },
  payment_audit: {
    label: 'Payments taken offline', group: 'Money',
    description: 'Zelle, transfer and cash reservations: reserved, receipt, confirmed by whom, voided, refunded.',
    keepNote: 'A financial record: kept 7 years for tax.',
  },
  invoice_events: {
    label: 'Commission invoice history', group: 'Money',
    description: 'Each invoice raised, paid, waived, credited or voided, and by whom.',
    keepNote: 'A financial record: kept 7 years for tax.',
  },
  webhook_events: {
    label: 'Stripe notifications', group: 'Money',
    description: 'What Stripe told us about payments, refunds and disputes, and whether it was handled.',
  },
  scans: {
    label: 'Door check-ins', group: 'Check-in',
    description: 'Each ticket scan at the door. Measured from the end of the event; disputed and held events are kept.',
  },
  scan_retention_runs: {
    label: 'Check-in clean-ups', group: 'Check-in',
    description: 'Each automatic clean-up of the check-in log: counts only.',
  },
  sms_messages: {
    label: 'SMS sent', group: 'Messaging',
    description: 'Every text message, its delivery and cost. Messages still being sent are kept.',
  },
  sms_attempts: {
    label: 'SMS provider attempts', group: 'Messaging',
    description: 'Each try at a provider for each message, with its error if any.',
  },
  sms_consent_log: {
    label: 'SMS consent', group: 'Messaging',
    description: 'Who agreed to texts or stopped them, when and how.',
    keepNote: 'Proof of consent: kept 5 years.',
  },
  vendor_application_events: {
    label: 'Vendor application history', group: 'Partners',
    description: 'Each step of every vendor application.',
  },
  sponsorship_deal_events: {
    label: 'Sponsorship history', group: 'Partners',
    description: 'Each step of every sponsorship deal.',
  },
});
const KEYS = Object.keys(LOGS);

function fail(code, message, status = 400) {
  const err = new Error(message);
  err.code = code;
  err.status = status;
  return err;
}

function assertLog(log) {
  if (!LOGS[log]) throw fail('UNKNOWN_LOG', 'That log does not exist.', 404);
}

/** The database's refusals, said plainly. */
function fromDb(error) {
  const m = String(error?.message || '');
  if (m.includes('PROTECTED')) return fail('PROTECTED', 'This log is a record we must keep. It can be archived once old enough, but not deleted.', 403);
  if (m.includes('TOO_RECENT')) return fail('TOO_RECENT', 'Those entries are too recent to remove. Choose an older cut-off.');
  if (m.includes('LOG_CHANGED')) return fail('LOG_CHANGED', 'The log changed while it was being archived, so nothing was removed. Try again.', 409);
  if (m.includes('CHECKSUM_MISMATCH')) return fail('CHECKSUM_MISMATCH', 'The archive file did not arrive intact, so nothing was removed. Try again.', 409);
  if (m.includes('REASON_REQUIRED')) return fail('VALIDATION_ERROR', 'Say why, in at least 10 characters.');
  if (m.includes('UNKNOWN_LOG')) return fail('UNKNOWN_LOG', 'That log does not exist.', 404);
  return new Error(m || 'log operation failed');
}

async function rpc(fn, args) {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw fromDb(error);
  return data;
}

const iso = (d) => (d ? new Date(d).toISOString() : null);

/** The cut-off for "older than N days", checked against the log's minimum. */
function cutoff(days, minDays, now = Date.now()) {
  const n = Number(days);
  if (!Number.isInteger(n) || n < 0) throw fail('VALIDATION_ERROR', 'Choose how old the entries must be.');
  if (n < minDays) throw fail('TOO_RECENT', `This log keeps at least ${minDays} days. Choose ${minDays} or more.`);
  return new Date(now - n * DAY).toISOString();
}

// ─── Overview ───────────────────────────────────────────────────────────────

async function overview() {
  const [stats, rules, archives] = await Promise.all([
    rpc('log_overview', {}),
    supabase.from('log_retention_rules').select('log_key, archive_after_days, updated_at'),
    supabase.from('log_archives').select('log_key, row_count, byte_size'),
  ]);
  if (rules.error) throw new Error(rules.error.message);
  if (archives.error) throw new Error(archives.error.message);
  const ruleBy = new Map((rules.data || []).map((r) => [r.log_key, r]));
  const archBy = new Map();
  for (const a of archives.data || []) {
    const t = archBy.get(a.log_key) || { files: 0, entries: 0, bytes: 0 };
    t.files += 1; t.entries += Number(a.row_count); t.bytes += Number(a.byte_size);
    archBy.set(a.log_key, t);
  }
  const byKey = new Map((stats || []).map((s) => [s.log_key, s]));
  return KEYS.map((key) => {
    const s = byKey.get(key) || {};
    const rule = ruleBy.get(key);
    return {
      key,
      ...LOGS[key],
      entries: Number(s.entries || 0),
      oldest: s.oldest || null,
      newest: s.newest || null,
      bytes: Number(s.bytes || 0),
      minDays: Number(s.min_days || 0),
      protected: s.protected === true,
      autoArchiveDays: rule ? Number(rule.archive_after_days) : null,
      archived: archBy.get(key) || { files: 0, entries: 0, bytes: 0 },
    };
  });
}

async function minDaysOf(log) {
  assertLog(log);
  const rows = await rpc('log_overview', {});
  const s = (rows || []).find((r) => r.log_key === log);
  return { minDays: Number(s?.min_days || 0), protected: s?.protected === true };
}

/**
 * How many entries an action would touch, before it is taken.
 * `days`: archive/delete preview. `from`/`to`: a download's range.
 */
async function preview(log, { days, from, to } = {}) {
  assertLog(log);
  const rule = await minDaysOf(log);
  const before = days === undefined || days === null || days === '' ? null : cutoff(days, rule.minDays);
  const [row] = await rpc('log_count', {
    p_log: log, p_before: before, p_upto: null, p_from: iso(from), p_to: iso(to),
  }) || [];
  return {
    log, before, ...rule,
    entries: Number(row?.entries || 0),
    firstAt: row?.first_at || null,
    lastAt: row?.last_at || null,
  };
}

// ─── Reading entries ────────────────────────────────────────────────────────

/** Every matching entry, 1,000 at a time, in (time, id) order. */
async function* entries(log, { before = null, upto = null, from = null, to = null, max = DOWNLOAD_MAX } = {}) {
  let afterTs = null;
  let afterId = null;
  let n = 0;
  for (;;) {
    // eslint-disable-next-line no-await-in-loop
    const page = await rpc('log_page', {
      p_log: log, p_before: before, p_upto: upto, p_from: iso(from), p_to: iso(to),
      p_after_ts: afterTs, p_after_id: afterId, p_limit: 1000,
    }) || [];
    for (const r of page) {
      n += 1;
      if (n > max) throw fail('TOO_LARGE', `More than ${max.toLocaleString('en')} entries. Choose a shorter date range.`, 413);
      yield r;
    }
    if (page.length < 1000) return;
    afterTs = page[page.length - 1].ts;
    afterId = page[page.length - 1].id;
  }
}

const stamp = (d) => (d ? new Date(d).toISOString().slice(0, 10) : 'start');

function fileName(log, ext, { from, to } = {}) {
  return `eventsli-${log.replace(/_/g, '-')}-${stamp(from)}-to-${to ? stamp(to) : stamp(new Date())}.${ext}`;
}

/**
 * Writes the download to `out` (an http response or any writable) as it is
 * read — a large log never sits whole in memory. Returns the entry count.
 */
async function writeDownload(out, log, { format = 'csv', from = null, to = null } = {}) {
  assertLog(log);
  let n = 0;
  let header = null;
  if (format === 'json') out.write('[\n');
  for await (const r of entries(log, { from, to })) {
    const e = r.entry || {};
    if (format === 'json') {
      out.write(`${n ? ',\n' : ''}${JSON.stringify(e)}`);
    } else {
      if (!header) { header = Object.keys(e); out.write(`﻿${line(header)}`); }
      out.write(line(header.map((k) => e[k])));
    }
    n += 1;
  }
  if (format === 'json') out.write('\n]\n');
  else if (!header) out.write('﻿no entries\r\n');
  return n;
}

/** A Writable-shaped collector, for the ZIP. */
function collector() {
  const parts = [];
  return { write: (s) => { parts.push(Buffer.from(s, 'utf8')); }, buffer: () => Buffer.concat(parts) };
}

/** Every log in one ZIP, one file each, plus a README of what is in it. */
async function downloadAll({ format = 'csv', from = null, to = null } = {}) {
  const files = [];
  const summary = [];
  let total = 0;
  for (const log of KEYS) {
    const c = collector();
    // eslint-disable-next-line no-await-in-loop
    const n = await writeDownload(c, log, { format, from, to });
    total += n;
    if (total > ALL_MAX) throw fail('TOO_LARGE', `More than ${ALL_MAX.toLocaleString('en')} entries in all. Choose a shorter date range.`, 413);
    files.push({ name: `${log.replace(/_/g, '-')}.${format}`, data: c.buffer() });
    summary.push(`${LOGS[log].label.padEnd(30)} ${String(n).padStart(9)}  ${log.replace(/_/g, '-')}.${format}`);
  }
  const readme = [
    'Eventsli — every platform log',
    `Exported ${new Date().toISOString()}`,
    `Range: ${from ? iso(from) : 'the beginning'} to ${to ? iso(to) : 'now'}`,
    '',
    'Log                              Entries  File',
    ...summary,
    '',
    `Total entries: ${total}`,
    '',
    'These files contain personal data (names, emails, phone numbers, IP hashes).',
    'Keep them somewhere access-controlled and delete them when no longer needed.',
    '',
  ].join('\r\n');
  files.unshift({ name: 'README.txt', data: readme });
  return { buffer: zip(files), entries: total, filename: `eventsli-all-logs-${stamp(from)}-to-${to ? stamp(to) : stamp(new Date())}.zip` };
}

// ─── Archiving ──────────────────────────────────────────────────────────────

/**
 * Moves every entry older than `days` into archive files, CHUNK at a time.
 * Each chunk is its own transaction in the database (write file + delete
 * exactly its entries); a chunk that fails stops the run with the earlier
 * ones kept, and says so.
 */
async function archive(log, { days, reason, actorId = null, automatic = false, chunkSize = CHUNK }) {
  const rule = await minDaysOf(log);
  const before = cutoff(days, rule.minDays);
  if (!reason || String(reason).trim().length < 10) throw fail('VALIDATION_ERROR', 'Say why, in at least 10 characters.');

  const done = [];
  let afterTs = null;
  let afterId = null;
  for (;;) {
    // Collect up to CHUNK entries, then every entry sharing the last one's
    // time — the chunk ends strictly before the next time, so `upto` cuts
    // cleanly and the database deletes exactly what the file holds.
    const rows = [];
    let upto = null;
    for (;;) {
      // eslint-disable-next-line no-await-in-loop
      const page = await rpc('log_page', {
        p_log: log, p_before: before, p_upto: null, p_from: null, p_to: null,
        p_after_ts: afterTs, p_after_id: afterId, p_limit: 1000,
      }) || [];
      let stop = false;
      for (const r of page) {
        if (rows.length >= chunkSize && new Date(r.ts).getTime() !== new Date(rows[rows.length - 1].ts).getTime()) {
          upto = r.ts;
          stop = true;
          break;
        }
        rows.push(r);
      }
      if (page.length) { afterTs = page[page.length - 1].ts; afterId = page[page.length - 1].id; }
      if (stop || page.length < 1000) break;
    }
    if (!rows.length) break;

    const jsonl = rows.map((r) => JSON.stringify(r.entry)).join('\n').concat('\n');
    const gz = zlib.gzipSync(Buffer.from(jsonl, 'utf8'), { level: 9 });
    const sha256 = crypto.createHash('sha256').update(gz).digest('hex');
    // eslint-disable-next-line no-await-in-loop
    const result = await rpc('log_archive', {
      p_log: log, p_before: before, p_upto: upto, p_expected: rows.length,
      p_content_b64: gz.toString('base64'), p_sha256: sha256,
      p_first: rows[0].ts, p_last: rows[rows.length - 1].ts,
      p_reason: String(reason).trim(), p_actor: actorId, p_automatic: automatic,
    }).catch((err) => {
      if (done.length) err.message += ` ${done.reduce((n, d) => n + d.archived, 0).toLocaleString('en')} entries were archived before this.`;
      throw err;
    });
    done.push({ archiveId: result.archive_id, archived: Number(result.archived), bytes: Number(result.bytes) });
    if (!upto) break;
    // The next chunk starts where this one stopped.
    afterTs = null; afterId = null;
  }
  return {
    log, before,
    archived: done.reduce((n, d) => n + d.archived, 0),
    files: done.length,
    bytes: done.reduce((n, d) => n + d.bytes, 0),
    archives: done.map((d) => d.archiveId),
  };
}

async function remove(log, { days, reason }) {
  const rule = await minDaysOf(log);
  if (rule.protected) throw fail('PROTECTED', 'This log is a record we must keep. It can be archived once old enough, but not deleted.', 403);
  const before = cutoff(days, rule.minDays);
  const deleted = await rpc('log_delete', { p_log: log, p_before: before, p_reason: String(reason || '').trim() });
  return { log, before, deleted: Number(deleted || 0) };
}

// ─── Archive files ──────────────────────────────────────────────────────────

const ARCHIVE_COLUMNS = 'id, log_key, cutoff, first_at, last_at, row_count, format, byte_size, sha256, reason, automatic, created_by, created_at';

async function listArchives({ log = null, from = 0, to = 49 } = {}) {
  let q = supabase.from('log_archives').select(ARCHIVE_COLUMNS, { count: 'exact' })
    .order('created_at', { ascending: false }).order('id').range(from, to);
  if (log) { assertLog(log); q = q.eq('log_key', log); }
  const { data, error, count } = await q;
  if (error) throw new Error(error.message);
  const ids = [...new Set((data || []).map((a) => a.created_by).filter(Boolean))];
  let people = new Map();
  if (ids.length) {
    const { data: p } = await supabase.from('profiles').select('id, full_name, email').in('id', ids);
    people = new Map((p || []).map((x) => [x.id, { name: x.full_name || null, email: x.email || null }]));
  }
  return {
    count,
    rows: (data || []).map((a) => ({
      id: a.id,
      log: a.log_key,
      label: LOGS[a.log_key]?.label || a.log_key,
      cutoff: a.cutoff,
      firstAt: a.first_at,
      lastAt: a.last_at,
      entries: Number(a.row_count),
      bytes: Number(a.byte_size),
      sha256: a.sha256,
      reason: a.reason,
      automatic: a.automatic,
      createdAt: a.created_at,
      createdBy: a.created_by ? people.get(a.created_by) || null : null,
    })),
  };
}

function bytesFrom(content) {
  // PostgREST returns bytea as "\x<hex>".
  if (typeof content === 'string' && content.startsWith('\\x')) return Buffer.from(content.slice(2), 'hex');
  return Buffer.from(content || '');
}

/** The archive file — as stored (.jsonl.gz), or unpacked to CSV or JSON. */
async function archiveFile(id, format = 'jsonl.gz') {
  const { data, error } = await supabase.from('log_archives')
    .select('id, log_key, first_at, last_at, content, sha256').eq('id', id).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw fail('NOT_FOUND', 'That archive does not exist.', 404);
  const gz = bytesFrom(data.content);
  const sha = crypto.createHash('sha256').update(gz).digest('hex');
  if (sha !== data.sha256) throw fail('CHECKSUM_MISMATCH', 'This archive no longer matches its checksum. It may be damaged.', 500);
  const base = `eventsli-${data.log_key.replace(/_/g, '-')}-archive-${stamp(data.first_at)}-to-${stamp(data.last_at)}`;
  if (format === 'jsonl.gz') return { buffer: gz, filename: `${base}.jsonl.gz`, contentType: 'application/gzip', sha256: sha };

  const rows = zlib.gunzipSync(gz).toString('utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  if (format === 'json') {
    return { buffer: Buffer.from(`${JSON.stringify(rows, null, 1)}\n`, 'utf8'), filename: `${base}.json`, contentType: 'application/octet-stream', sha256: sha };
  }
  const header = rows.length ? Object.keys(rows[0]) : [];
  const csv = `﻿${line(header)}${rows.map((r) => line(header.map((k) => r[k]))).join('')}`;
  return { buffer: Buffer.from(csv, 'utf8'), filename: `${base}.csv`, contentType: 'text/csv; charset=utf-8', sha256: sha };
}

async function deleteArchive(id) {
  const { data, error } = await supabase.from('log_archives')
    .delete().eq('id', id).select('id, log_key, row_count, first_at, last_at, sha256');
  if (error) throw new Error(error.message);
  if (!data?.length) throw fail('NOT_FOUND', 'That archive does not exist.', 404);
  const a = data[0];
  return { id: a.id, log: a.log_key, entries: Number(a.row_count), firstAt: a.first_at, lastAt: a.last_at, sha256: a.sha256 };
}

// ─── Automatic archiving ────────────────────────────────────────────────────

async function setRule(log, { days, actorId }) {
  const rule = await minDaysOf(log);
  if (days === null || days === undefined || days === '') {
    const { error } = await supabase.from('log_retention_rules').delete().eq('log_key', log);
    if (error) throw new Error(error.message);
    return { log, autoArchiveDays: null };
  }
  const n = Number(days);
  if (!Number.isInteger(n) || n < Math.max(1, rule.minDays) || n > 36500) {
    throw fail('TOO_RECENT', `Choose at least ${Math.max(1, rule.minDays)} days for this log.`);
  }
  const { error } = await supabase.from('log_retention_rules').upsert({
    log_key: log, archive_after_days: n, updated_by: actorId || null, updated_at: new Date().toISOString(),
  }, { onConflict: 'log_key' });
  if (error) throw new Error(error.message);
  return { log, autoArchiveDays: n };
}

/** The scheduler's daily pass: each rule, archived, and written to the audit log. */
async function runRules() {
  const { data, error } = await supabase.from('log_retention_rules').select('log_key, archive_after_days');
  if (error) throw new Error(error.message);
  const results = [];
  for (const r of data || []) {
    if (!LOGS[r.log_key]) continue;
    try {
      // eslint-disable-next-line no-await-in-loop
      const result = await archive(r.log_key, {
        days: r.archive_after_days, automatic: true,
        reason: `Automatic: entries older than ${r.archive_after_days} days`,
      });
      if (result.archived) {
        // eslint-disable-next-line no-await-in-loop
        await require('./auditService').writeAudit(null, {
          action: 'logs.archived', targetType: 'log', targetId: null,
          payload: { log: r.log_key, automatic: true, olderThanDays: r.archive_after_days, ...result },
        });
      }
      results.push(result);
    } catch (err) {
      logger.error({ err: err.message, log: r.log_key }, 'automatic log archive failed');
      results.push({ log: r.log_key, error: err.message });
    }
  }
  return results;
}

module.exports = {
  LOGS, KEYS, overview, preview, writeDownload, downloadAll, fileName, archive, remove,
  listArchives, archiveFile, deleteArchive, setRule, runRules, cutoff,
};
