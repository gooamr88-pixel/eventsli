const logs = require('../../services/logService');
const { writeAudit } = require('../../services/auditService');
const { sendOk, sendFail } = require('../../utils/responseEnvelope');
const { parsePagination, buildMeta } = require('../../middleware/pagination');

/**
 * Admin › Logs (2026-11-29): every platform log — download, archive, delete,
 * automatic archiving, and the archive files themselves.
 *
 * Reading and downloading are for admins; anything that removes or changes
 * what is kept is for super admins (routes/admin/logRoutes.js). Every action,
 * downloads included — they carry personal data out of the platform — is
 * written to the audit log as `logs.*`, which this system never removes.
 */

function failed(res, next, err) {
  if (err.code && err.status) return sendFail(res, { status: err.status, error: err.code, message: err.message });
  return next(err);
}

const range = (q) => ({ from: q.from || null, to: q.to || null });

function attach(res, filename, contentType) {
  res.setHeader('Content-Type', contentType);
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
}

// GET /admin/logs
async function overview(req, res, next) {
  try { return sendOk(res, await logs.overview()); } catch (err) { return failed(res, next, err); }
}

// GET /admin/logs/:log/preview?days= | ?from=&to=
async function preview(req, res, next) {
  try {
    return sendOk(res, await logs.preview(req.params.log, { days: req.query.days, ...range(req.query) }));
  } catch (err) { return failed(res, next, err); }
}

// GET /admin/logs/:log/download?format=csv|json&from=&to=
/**
 * Streamed. The audit entry is written FIRST: a download that fails half way
 * still took data out, and must still be on record.
 */
async function download(req, res, next) {
  const { log } = req.params;
  const format = req.query.format === 'json' ? 'json' : 'csv';
  try {
    if (!logs.LOGS[log]) return sendFail(res, { status: 404, error: 'UNKNOWN_LOG', message: 'That log does not exist.' });
    await writeAudit(req, {
      action: 'logs.downloaded', targetType: 'log', targetId: null,
      payload: { log, format, ...range(req.query) },
    });
    attach(res, logs.fileName(log, format, range(req.query)), format === 'json' ? 'application/octet-stream' : 'text/csv; charset=utf-8');
    await logs.writeDownload(res, log, { format, ...range(req.query) });
    return res.end();
  } catch (err) {
    if (res.headersSent) { res.destroy(err); return undefined; }
    return failed(res, next, err);
  }
}

// GET /admin/logs/download-all?format=csv|json&from=&to=
async function downloadAll(req, res, next) {
  const format = req.query.format === 'json' ? 'json' : 'csv';
  try {
    await writeAudit(req, {
      action: 'logs.downloaded', targetType: 'log', targetId: null,
      payload: { log: 'all', format, ...range(req.query) },
    });
    const file = await logs.downloadAll({ format, ...range(req.query) });
    attach(res, file.filename, 'application/zip');
    res.setHeader('X-Entries', String(file.entries));
    return res.end(file.buffer);
  } catch (err) { return failed(res, next, err); }
}

// POST /admin/logs/:log/archive   { days, reason, confirm: 'ARCHIVE' }
async function archive(req, res, next) {
  try {
    const result = await logs.archive(req.params.log, {
      days: Number(req.body.days), reason: req.body.reason, actorId: req.user.id,
    });
    await writeAudit(req, {
      action: 'logs.archived', targetType: 'log', targetId: null,
      payload: { ...result, olderThanDays: Number(req.body.days), reason: String(req.body.reason).trim() },
    });
    return sendOk(res, result);
  } catch (err) { return failed(res, next, err); }
}

// POST /admin/logs/:log/delete   { days, reason, confirm: 'DELETE' }
async function remove(req, res, next) {
  try {
    const result = await logs.remove(req.params.log, { days: Number(req.body.days), reason: req.body.reason });
    await writeAudit(req, {
      action: 'logs.deleted', targetType: 'log', targetId: null,
      payload: { ...result, olderThanDays: Number(req.body.days), reason: String(req.body.reason).trim() },
    });
    return sendOk(res, result);
  } catch (err) { return failed(res, next, err); }
}

// PUT /admin/logs/:log/rule   { days: number | null }
async function setRule(req, res, next) {
  try {
    const days = req.body.days === null || req.body.days === '' ? null : Number(req.body.days);
    const result = await logs.setRule(req.params.log, { days, actorId: req.user.id });
    await writeAudit(req, { action: 'logs.rule_changed', targetType: 'log', targetId: null, payload: result });
    return sendOk(res, result);
  } catch (err) { return failed(res, next, err); }
}

// GET /admin/log-archives?log=
async function archives(req, res, next) {
  try {
    const p = parsePagination(req, { sortable: ['created_at'], defaultSort: 'created_at' });
    const { rows, count } = await logs.listArchives({ log: req.query.log || null, from: p.from, to: p.to });
    return sendOk(res, rows, { pagination: buildMeta(p, count) });
  } catch (err) { return failed(res, next, err); }
}

// GET /admin/log-archives/:archiveId/download?format=jsonl.gz|csv|json
async function archiveDownload(req, res, next) {
  try {
    const format = ['csv', 'json'].includes(req.query.format) ? req.query.format : 'jsonl.gz';
    const file = await logs.archiveFile(req.params.archiveId, format);
    await writeAudit(req, {
      action: 'logs.archive_downloaded', targetType: 'log_archive', targetId: req.params.archiveId,
      payload: { format },
    });
    attach(res, file.filename, file.contentType);
    res.setHeader('X-Checksum-SHA256', file.sha256);
    return res.end(file.buffer);
  } catch (err) { return failed(res, next, err); }
}

// DELETE /admin/log-archives/:archiveId   { reason, confirm: 'DELETE' }
async function archiveDelete(req, res, next) {
  try {
    const result = await logs.deleteArchive(req.params.archiveId);
    await writeAudit(req, {
      action: 'logs.archive_deleted', targetType: 'log_archive', targetId: req.params.archiveId,
      payload: { ...result, reason: String(req.body.reason).trim() },
    });
    return sendOk(res, result);
  } catch (err) { return failed(res, next, err); }
}

module.exports = {
  overview, preview, download, downloadAll, archive, remove, setRule, archives, archiveDownload, archiveDelete,
};
