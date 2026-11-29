import { get } from '../../utils/apiClient';

/**
 * Downloads from Admin › Logs. The API streams the file; it arrives here as a
 * Blob and is handed to the browser as a normal download. Ten minutes, not
 * the client's default timeout: "everything" on a busy platform is large.
 */
const LONG = 10 * 60_000;

export function saveBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

const day = (d) => (d ? new Date(d).toISOString().slice(0, 10) : null);
const slug = (key) => key.replace(/_/g, '-');

function query({ format, from, to }) {
  const q = new URLSearchParams();
  if (format) q.set('format', format);
  if (from) q.set('from', new Date(from).toISOString());
  if (to) q.set('to', new Date(to).toISOString());
  return q.toString();
}

/** One log, as CSV or JSON, optionally for a date range. */
export async function downloadLog(key, { format = 'csv', from = null, to = null } = {}) {
  const blob = await get(`/admin/logs/${key}/download?${query({ format, from, to })}`, { noRedirect: true, timeoutMs: LONG, cache: 'no-store' });
  saveBlob(blob, `eventsli-${slug(key)}-${day(from) || 'start'}-to-${day(to) || day(new Date())}.${format}`);
}

/** Every log, one ZIP. */
export async function downloadAllLogs({ format = 'csv', from = null, to = null } = {}) {
  const blob = await get(`/admin/logs/download-all?${query({ format, from, to })}`, { noRedirect: true, timeoutMs: LONG, cache: 'no-store' });
  saveBlob(blob, `eventsli-all-logs-${day(from) || 'start'}-to-${day(to) || day(new Date())}.zip`);
}

const EXT = { 'jsonl.gz': 'jsonl.gz', csv: 'csv', json: 'json' };

/** An archive file: as stored (.jsonl.gz, checksummed) or unpacked. */
export async function downloadArchive(archive, format = 'jsonl.gz') {
  const blob = await get(`/admin/log-archives/${archive.id}/download?format=${encodeURIComponent(format)}`, { noRedirect: true, timeoutMs: LONG, cache: 'no-store' });
  saveBlob(blob, `eventsli-${slug(archive.log)}-archive-${day(archive.firstAt)}-to-${day(archive.lastAt)}.${EXT[format]}`);
}

export function formatBytes(n) {
  const b = Number(n) || 0;
  if (b < 1024) return `${b} B`;
  if (b < 1024 ** 2) return `${(b / 1024).toFixed(b < 10 * 1024 ? 1 : 0)} KB`;
  if (b < 1024 ** 3) return `${(b / 1024 ** 2).toFixed(1)} MB`;
  return `${(b / 1024 ** 3).toFixed(2)} GB`;
}

/** "90 days", "1 year", "7 years". */
export function formatDays(d) {
  const n = Number(d) || 0;
  if (n === 0) return 'no minimum';
  if (n % 365 === 0) return `${n / 365} ${n === 365 ? 'year' : 'years'}`;
  if (n === 2555) return '7 years';
  return `${n} days`;
}
