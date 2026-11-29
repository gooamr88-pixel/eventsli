'use client';

import { useEffect, useRef, useState } from 'react';
import { get, post, put, del } from '../../utils/apiClient';
import { messageFor } from '../../utils/errors';
import { useModal } from '../../hooks/useModal';
import { useToast } from '../../components/ui/Toast';
import NavIcon from '../../components/shell/NavIcon';
import { downloadLog, downloadAllLogs, formatDays } from './logFiles';

/**
 * The dialogs of Admin › Logs (2026-11-29). Each destructive one asks the same
 * three things the audit log's "Clear" already asked, in the same order:
 * what goes (with the count, from the API), a copy first, then a reason and a
 * typed word. The API refuses anything this screen would not allow.
 */

function Shell({ title, lede, onClose, children, labelId }) {
  const ref = useRef(null);
  useModal(ref, onClose);
  return (
    <div className="es-backdrop" role="presentation" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={ref} role="dialog" aria-modal="true" aria-labelledby={labelId} className="es-backdrop__panel fx-stack fx-stack--sm">
        <div>
          <h2 id={labelId} className="text-lg">{title}</h2>
          {lede && <p className="mt-1 text-sm text-muted">{lede}</p>}
        </div>
        {children}
      </div>
    </div>
  );
}

const AGES = [0, 30, 90, 180, 365, 730, 1825, 2555];

function ageOptions(minDays) {
  const list = AGES.filter((d) => d >= minDays);
  return list.length ? list : [minDays];
}

const ageLabel = (d) => (d === 0 ? 'Everything that can go' : `Older than ${formatDays(d)}`);

/** Archive or delete one log. `mode`: 'archive' | 'delete'. */
export function RemoveDialog({ log, mode, onClose, onDone }) {
  const toast = useToast();
  const options = ageOptions(log.minDays);
  const [days, setDays] = useState(options.includes(365) ? 365 : options[0]);
  const [count, setCount] = useState(null);
  const [reason, setReason] = useState('');
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const [copied, setCopied] = useState(false);
  const word = mode === 'archive' ? 'ARCHIVE' : 'DELETE';

  // How many entries this choice touches — counted by the API, never guessed.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const r = await get(`/admin/logs/${log.key}/preview?days=${days}`, { noRedirect: true, cache: 'no-store' });
        if (!cancelled) setCount(r);
      } catch (err) {
        if (!cancelled) { setCount(null); setError(err); }
      }
    })();
    return () => { cancelled = true; };
  }, [log.key, days]);

  async function copy() {
    setBusy('copy');
    setError(null);
    try {
      await downloadLog(log.key, { format: 'csv', to: count?.before || null });
      setCopied(true);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(null);
    }
  }

  async function go() {
    setBusy('go');
    setError(null);
    try {
      const r = await post(`/admin/logs/${log.key}/${mode}`, { days, reason: reason.trim(), confirm: typed.trim() }, { noRedirect: true, timeoutMs: 10 * 60_000 });
      const n = Number(mode === 'archive' ? r?.archived : r?.deleted) || 0;
      toast.success(mode === 'archive'
        ? `${n.toLocaleString('en')} entries moved into ${r?.files || 0} archive ${r?.files === 1 ? 'file' : 'files'}. You can download them below.`
        : `${n.toLocaleString('en')} entries deleted. This is recorded in the audit log.`,
      { title: mode === 'archive' ? `${log.label} archived` : `${log.label} cleared` });
      onDone?.();
      onClose();
    } catch (err) {
      setError(err);
      setBusy(null);
    }
  }

  const n = count?.entries ?? null;
  const ready = typed.trim() === word && reason.trim().length >= 10 && n > 0;

  return (
    <Shell
      labelId="log-remove-title"
      title={mode === 'archive' ? `Archive ${log.label.toLowerCase()}` : `Delete from ${log.label.toLowerCase()}`}
      lede={mode === 'archive'
        ? 'Entries move into a compressed, checksummed archive file you can download at any time. They leave the live log in the same step, or not at all.'
        : 'Deleted entries cannot be brought back. Archiving keeps a copy instead.'}
      onClose={onClose}
    >
      {log.protected && log.keepNote && (
        <p className="text-sm text-muted">{log.keepNote} Nothing younger than {formatDays(log.minDays)} can be archived.</p>
      )}
      {!log.protected && log.minDays > 0 && (
        <p className="text-sm text-muted">This log keeps at least {formatDays(log.minDays)}.</p>
      )}

      <label className="fx-stack gap-1.5 text-sm text-ink">
        Which entries
        <select className="es-input" value={days} onChange={(e) => { setDays(Number(e.target.value)); setCount(null); setCopied(false); }}>
          {options.map((d) => <option key={d} value={d}>{ageLabel(d)}</option>)}
        </select>
      </label>
      <p className="text-sm" role="status">
        {n === null ? 'Counting…' : n === 0
          ? 'Nothing to remove for this choice.'
          : <><b className="es-nums">{n.toLocaleString('en')}</b> {n === 1 ? 'entry' : 'entries'} will {mode === 'archive' ? 'be archived' : 'be deleted'}.</>}
      </p>

      {mode === 'delete' && (
        <div className="fx-row items-center gap-2">
          <button type="button" className="es-btn es-btn--secondary es-btn--sm" onClick={copy} disabled={busy !== null || !n}>
            <NavIcon name="download" size={16} />
            {busy === 'copy' ? 'Preparing…' : 'Download a copy first (CSV)'}
          </button>
          {copied && <span className="text-sm text-muted">Saved</span>}
        </div>
      )}

      <label className="fx-stack gap-1.5 text-sm text-ink">
        Why?
        <textarea className="es-input" rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)}
          placeholder={mode === 'archive' ? 'For example: yearly archive of last year’s activity' : 'For example: clearing test data before launch'} />
      </label>
      <label className="fx-stack gap-1.5 text-sm text-ink">
        Type <b>{word}</b> to confirm
        <input className="es-input" value={typed} autoComplete="off" onChange={(e) => setTyped(e.target.value)} />
      </label>

      {error && <p role="alert" className="text-sm text-danger">{messageFor(error)}</p>}

      <div className="fx-row fx-row--between">
        <button type="button" className="es-btn es-btn--ghost" onClick={onClose}>Cancel</button>
        <button type="button" className={`es-btn ${mode === 'delete' ? 'es-btn--danger' : 'es-btn--primary'}`} disabled={!ready || busy !== null} onClick={go}>
          {busy === 'go'
            ? (mode === 'archive' ? 'Archiving…' : 'Deleting…')
            : `${mode === 'archive' ? 'Archive' : 'Delete'}${n ? ` ${n.toLocaleString('en')} ${n === 1 ? 'entry' : 'entries'}` : ''}`}
        </button>
      </div>
    </Shell>
  );
}

/** Automatic archiving for one log: every day, entries older than N days. */
export function RuleDialog({ log, onClose, onDone }) {
  const toast = useToast();
  const min = Math.max(1, log.minDays);
  const [on, setOn] = useState(log.autoArchiveDays !== null);
  const [days, setDays] = useState(String(log.autoArchiveDays ?? Math.max(min, 365)));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const n = Number(days);
  const valid = !on || (Number.isInteger(n) && n >= min && n <= 36500);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await put(`/admin/logs/${log.key}/rule`, { days: on ? n : null }, { noRedirect: true });
      toast.success(on ? `Every day, entries older than ${formatDays(n)} are archived.` : 'Automatic archiving is off.', { title: log.label });
      onDone?.();
      onClose();
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  }

  return (
    <Shell labelId="log-rule-title" title={`Automatic archiving — ${log.label.toLowerCase()}`}
      lede="Once a day, entries older than this move into an archive file, recorded in the audit log as automatic. Nothing is ever deleted automatically."
      onClose={onClose}>
      <label className="es-check">
        <input type="checkbox" className="es-check__box" checked={on} onChange={(e) => setOn(e.target.checked)} />
        <span className="text-sm text-ink">Archive this log automatically</span>
      </label>
      {on && (
        <label className="fx-stack gap-1.5 text-sm text-ink">
          Keep in the live log for (days)
          <input className="es-input es-nums" inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value.replace(/\D/g, ''))} />
          <span className="text-xs text-muted">At least {min} {min === 1 ? 'day' : 'days'} for this log{n >= 365 ? ` · ${formatDays(n)}` : ''}.</span>
        </label>
      )}
      {error && <p role="alert" className="text-sm text-danger">{messageFor(error)}</p>}
      <div className="fx-row fx-row--between">
        <button type="button" className="es-btn es-btn--ghost" onClick={onClose}>Cancel</button>
        <button type="button" className="es-btn es-btn--primary" disabled={!valid || busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>
      </div>
    </Shell>
  );
}

/** Download one log — or, with no `log`, everything as one ZIP. */
export function DownloadDialog({ log = null, onClose }) {
  const toast = useToast();
  const [format, setFormat] = useState('csv');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  async function go() {
    setBusy(true);
    setError(null);
    try {
      // The "to" day is included: the range ends at the start of the next day.
      const end = to ? new Date(new Date(`${to}T00:00:00`).getTime() + 86_400_000) : null;
      const start = from ? new Date(`${from}T00:00:00`) : null;
      if (log) await downloadLog(log.key, { format, from: start, to: end });
      else await downloadAllLogs({ format, from: start, to: end });
      toast.success('Saved to your downloads. It contains personal data — keep it somewhere safe.', { title: 'Downloaded' });
      onClose();
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  }

  return (
    <Shell labelId="log-download-title" title={log ? `Download ${log.label.toLowerCase()}` : 'Download every log'}
      lede={log ? log.description : 'One ZIP file: a file for each log, and a README listing what is in it.'}
      onClose={onClose}>
      <fieldset className="fx-stack fx-stack--sm gap-2">
        <legend className="text-sm font-medium text-ink">Format</legend>
        <label className="es-check">
          <input type="radio" name="log-format" className="es-check__box" checked={format === 'csv'} onChange={() => setFormat('csv')} />
          <span className="text-sm text-ink">CSV — opens in Excel or Google Sheets</span>
        </label>
        <label className="es-check">
          <input type="radio" name="log-format" className="es-check__box" checked={format === 'json'} onChange={() => setFormat('json')} />
          <span className="text-sm text-ink">JSON — complete, for other systems</span>
        </label>
      </fieldset>
      <div className="grid grid-cols-2 gap-2">
        <label className="fx-stack gap-1.5 text-sm text-ink">
          From (optional)
          <input type="date" className="es-input" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label className="fx-stack gap-1.5 text-sm text-ink">
          To (optional)
          <input type="date" className="es-input" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
        </label>
      </div>
      <p className="text-xs text-muted">Every download is recorded in the audit log with your name.</p>
      {error && <p role="alert" className="text-sm text-danger">{messageFor(error)}</p>}
      <div className="fx-row fx-row--between">
        <button type="button" className="es-btn es-btn--ghost" onClick={onClose}>Cancel</button>
        <button type="button" className="es-btn es-btn--primary" disabled={busy} onClick={go}>
          <NavIcon name="download" size={16} />
          {busy ? 'Preparing…' : log ? 'Download' : 'Download ZIP'}
        </button>
      </div>
    </Shell>
  );
}

/** Deleting an archive file: the last copy of those entries. */
export function DeleteArchiveDialog({ archive, onClose, onDone }) {
  const toast = useToast();
  const [reason, setReason] = useState('');
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const ready = typed.trim() === 'DELETE' && reason.trim().length >= 10;

  async function go() {
    setBusy(true);
    setError(null);
    try {
      await del(`/admin/log-archives/${archive.id}`, { body: JSON.stringify({ reason: reason.trim(), confirm: 'DELETE' }), headers: { 'Content-Type': 'application/json' }, noRedirect: true });
      toast.success('The archive file is deleted. This is recorded in the audit log.', { title: 'Archive deleted' });
      onDone?.();
      onClose();
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  }

  return (
    <Shell labelId="archive-delete-title" title="Delete this archive file?"
      lede={`${archive.entries.toLocaleString('en')} entries of ${archive.label.toLowerCase()}. This is the only copy left on the platform — download it first if it may be needed.`}
      onClose={onClose}>
      <label className="fx-stack gap-1.5 text-sm text-ink">
        Why?
        <textarea className="es-input" rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      <label className="fx-stack gap-1.5 text-sm text-ink">
        Type <b>DELETE</b> to confirm
        <input className="es-input" value={typed} autoComplete="off" onChange={(e) => setTyped(e.target.value)} />
      </label>
      {error && <p role="alert" className="text-sm text-danger">{messageFor(error)}</p>}
      <div className="fx-row fx-row--between">
        <button type="button" className="es-btn es-btn--ghost" onClick={onClose}>Cancel</button>
        <button type="button" className="es-btn es-btn--danger" disabled={!ready || busy} onClick={go}>{busy ? 'Deleting…' : 'Delete archive'}</button>
      </div>
    </Shell>
  );
}
