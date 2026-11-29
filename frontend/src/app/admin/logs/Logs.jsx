'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useApi } from '../../hooks/useApi';
import { useAuth } from '../../hooks/useAuth';
import { useToast } from '../../components/ui/Toast';
import { messageFor } from '../../utils/errors';
import { formatEventTime } from '../../lib/eventTime';
import { PageHeader, Panel } from '../../components/ui/Page';
import { Pagination } from '../../components/ui/Filters';
import DataTable from '../../components/ui/DataTable';
import { Kpi, KpiRow } from '../../components/ui/Kpi';
import MoreActions, { MoreItem, MoreDivider } from '../../components/ui/MoreActions';
import { Loading, ErrorNotice } from '../../components/Feedback';
import NavIcon from '../../components/shell/NavIcon';
import { RemoveDialog, RuleDialog, DownloadDialog, DeleteArchiveDialog } from './LogDialogs';
import { downloadArchive, formatBytes, formatDays } from './logFiles';

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * ADMIN › LOGS (owner, 2026-11-29: "download / delete / archive all logs in
 * all platform professionally").
 *
 * Every log on the platform in one place: how big it is, how old, the rule
 * that protects it, and what can be done with it.
 *   · Download — any admin; one log or every log as a ZIP; recorded.
 *   · Archive — super admin; entries move into a checksummed file, kept here.
 *   · Delete — super admin; never for the payment, invoice and consent logs.
 *   · Automatic — super admin; daily archiving past an age. Never deletes.
 * The records of removing anything (logs.*) are never removed themselves.
 * ─────────────────────────────────────────────────────────────────────────────
 */
const day = (iso) => (iso ? formatEventTime(iso, undefined, { time: false }) : '—');
const sum = (rows, f) => rows.reduce((n, r) => n + (Number(f(r)) || 0), 0);

export default function Logs() {
  const { user } = useAuth();
  const boss = Boolean(user?.isSuperAdmin);
  const toast = useToast();
  const { data, error, loading, reload } = useApi('/admin/logs');
  const [archivePage, setArchivePage] = useState(1);
  const archives = useApi(`/admin/log-archives?limit=20&page=${archivePage}`, { raw: true });
  const [dialog, setDialog] = useState(null);
  const [busyArchive, setBusyArchive] = useState(null);

  const logs = Array.isArray(data) ? data : [];
  const files = archives.data?.data || [];
  const refresh = () => { reload(); archives.reload(); };

  async function getArchive(a, format) {
    setBusyArchive(a.id);
    try {
      await downloadArchive(a, format);
    } catch (err) {
      toast.error(messageFor(err), { title: 'Download failed' });
    } finally {
      setBusyArchive(null);
    }
  }

  if (error) return <ErrorNotice error={error} onRetry={reload} />;
  if (loading && !data) return <Loading variant="stats" rows={4} label="Loading the logs" />;

  return (
    <div className="fx-stack">
      <PageHeader
        eyebrow="Governance"
        icon="list"
        title="Logs"
        lede="Every record the platform keeps of what happened — download it, archive it, or clear what is no longer needed. Payment, invoice and consent records are kept as the law requires."
        actions={(
          <>
            <Link href="/admin/audit" className="es-btn es-btn--secondary es-btn--sm">Audit log</Link>
            <button type="button" className="es-btn es-btn--primary es-btn--sm" onClick={() => setDialog({ kind: 'download' })}>
              <NavIcon name="download" size={16} /> Download every log
            </button>
          </>
        )}
      />

      <KpiRow label="Logs at a glance" tiles>
        <Kpi icon="list" label="Live entries" value={sum(logs, (l) => l.entries).toLocaleString('en')} note={`Across ${logs.length} logs`} />
        <Kpi icon="layers" label="Space used" value={formatBytes(sum(logs, (l) => l.bytes))} note="Tables and their indexes" />
        <Kpi
          icon="archive"
          label="Archived"
          value={sum(logs, (l) => l.archived?.entries).toLocaleString('en')}
          note={`${sum(logs, (l) => l.archived?.files)} files · ${formatBytes(sum(logs, (l) => l.archived?.bytes))}`}
        />
        <Kpi icon="clock" label="Automatic archiving" value={logs.filter((l) => l.autoArchiveDays !== null).length} note="Logs archived daily by age" />
      </KpiRow>

      {!boss && (
        <p className="text-sm text-muted">You can view and download logs. Archiving, deleting and automatic rules are for super admins.</p>
      )}

      <DataTable
        caption="Platform logs"
        rows={logs.map((l) => ({ ...l, id: l.key }))}
        columns={[
          {
            key: 'log',
            label: 'Log',
            primary: true,
            render: (l) => (
              <span className="fx-stack fx-stack--sm gap-0.5">
                <span className="text-ink">
                  {l.label}
                  {l.protected && <span className="es-pill es-pill--warning ms-2">Protected</span>}
                </span>
                <span className="text-xs text-muted">{l.group} · {l.description}</span>
                {l.keepNote && <span className="text-xs text-muted">{l.keepNote}</span>}
              </span>
            ),
          },
          { key: 'entries', label: 'Entries', align: 'end', render: (l) => <span className="es-nums text-ink">{l.entries.toLocaleString('en')}</span> },
          {
            key: 'span',
            label: 'From – to',
            render: (l) => <span className="text-sm whitespace-nowrap">{l.entries ? `${day(l.oldest)} – ${day(l.newest)}` : '—'}</span>,
          },
          { key: 'size', label: 'Size', align: 'end', render: (l) => <span className="es-nums text-sm">{formatBytes(l.bytes)}</span> },
          {
            key: 'rule',
            label: 'Kept',
            wide: true,
            render: (l) => (
              <span className="fx-stack fx-stack--sm gap-0.5 text-xs text-muted">
                <span>{l.minDays ? `At least ${formatDays(l.minDays)}` : 'No minimum'}{l.protected ? ' · never deleted' : ''}</span>
                <span>{l.autoArchiveDays !== null ? `Archived daily after ${formatDays(l.autoArchiveDays)}` : 'No automatic archiving'}</span>
                {l.archived?.files > 0 && <span>{l.archived.entries.toLocaleString('en')} archived in {l.archived.files} {l.archived.files === 1 ? 'file' : 'files'}</span>}
              </span>
            ),
          },
          {
            key: 'actions',
            label: 'Actions',
            hideLabel: true,
            align: 'end',
            render: (l) => (
              <span className="fx-row justify-end gap-1">
                <button type="button" className="es-btn es-btn--ghost es-btn--sm" onClick={() => setDialog({ kind: 'download', log: l })}>
                  Download
                </button>
                {boss && (
                  <MoreActions compact align="end" srLabel={`More for ${l.label}`}>
                    <MoreItem icon="archive" onClick={() => setDialog({ kind: 'archive', log: l })} disabled={!l.entries}>Archive…</MoreItem>
                    <MoreItem icon="clock" onClick={() => setDialog({ kind: 'rule', log: l })}>Automatic archiving…</MoreItem>
                    {!l.protected && <MoreDivider />}
                    {!l.protected && (
                      <MoreItem icon="trash" tone="danger" onClick={() => setDialog({ kind: 'delete', log: l })} disabled={!l.entries}>Delete…</MoreItem>
                    )}
                  </MoreActions>
                )}
              </span>
            ),
          },
        ]}
      />

      <Panel
        icon="archive"
        title="Archive files"
        description="Entries moved out of the live logs. Each file is compressed and checked against its SHA-256 every time it is downloaded."
      >
        {archives.error ? (
          <ErrorNotice error={archives.error} onRetry={archives.reload} />
        ) : archives.loading && !archives.data ? (
          <Loading variant="list" rows={3} label="Loading archive files" />
        ) : files.length === 0 ? (
          <p className="text-sm text-muted">No archives yet. Archive a log, or turn on automatic archiving, and its files appear here.</p>
        ) : (
          <>
            <DataTable
              caption="Archive files"
              rows={files}
              columns={[
                {
                  key: 'log',
                  label: 'Log',
                  primary: true,
                  render: (a) => (
                    <span className="fx-stack fx-stack--sm gap-0.5">
                      <span className="text-ink">{a.label}</span>
                      <span className="text-xs text-muted">{day(a.firstAt)} – {day(a.lastAt)}</span>
                    </span>
                  ),
                },
                { key: 'entries', label: 'Entries', align: 'end', render: (a) => <span className="es-nums">{a.entries.toLocaleString('en')}</span> },
                { key: 'size', label: 'Size', align: 'end', render: (a) => <span className="es-nums text-sm">{formatBytes(a.bytes)}</span> },
                {
                  key: 'who',
                  label: 'Archived',
                  wide: true,
                  render: (a) => (
                    <span className="fx-stack fx-stack--sm gap-0.5 text-xs text-muted">
                      <span>
                        {formatEventTime(a.createdAt)} · {a.automatic ? 'automatic' : (a.createdBy?.name || a.createdBy?.email || 'an admin')}
                      </span>
                      <span className="fx-break">{a.reason}</span>
                      <span className="font-mono" title={a.sha256}>SHA-256 {a.sha256.slice(0, 12)}…</span>
                    </span>
                  ),
                },
                {
                  key: 'actions',
                  label: 'Actions',
                  hideLabel: true,
                  align: 'end',
                  render: (a) => (
                    <span className="fx-row justify-end gap-1">
                      <button type="button" className="es-btn es-btn--ghost es-btn--sm" disabled={busyArchive === a.id} onClick={() => getArchive(a, 'csv')}>
                        {busyArchive === a.id ? 'Preparing…' : 'CSV'}
                      </button>
                      <MoreActions compact align="end" srLabel={`More for this ${a.label} archive`}>
                        <MoreItem icon="download" onClick={() => getArchive(a, 'jsonl.gz')}>Original file (.jsonl.gz)</MoreItem>
                        <MoreItem icon="download" onClick={() => getArchive(a, 'json')}>JSON</MoreItem>
                        {boss && <MoreDivider />}
                        {boss && <MoreItem icon="trash" tone="danger" onClick={() => setDialog({ kind: 'deleteArchive', archive: a })}>Delete file…</MoreItem>}
                      </MoreActions>
                    </span>
                  ),
                },
              ]}
            />
            <Pagination pagination={archives.data?.pagination} onPage={setArchivePage} />
          </>
        )}
      </Panel>

      {dialog?.kind === 'download' && <DownloadDialog log={dialog.log || null} onClose={() => setDialog(null)} />}
      {(dialog?.kind === 'archive' || dialog?.kind === 'delete') && (
        <RemoveDialog log={dialog.log} mode={dialog.kind} onClose={() => setDialog(null)} onDone={refresh} />
      )}
      {dialog?.kind === 'rule' && <RuleDialog log={dialog.log} onClose={() => setDialog(null)} onDone={refresh} />}
      {dialog?.kind === 'deleteArchive' && <DeleteArchiveDialog archive={dialog.archive} onClose={() => setDialog(null)} onDone={refresh} />}
    </div>
  );
}
