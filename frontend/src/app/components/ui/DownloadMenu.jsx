'use client';

import { useState } from 'react';
import { messageFor } from '../../utils/errors';
import { useToast } from './Toast';
import MoreActions, { MoreItem } from './MoreActions';
import NavIcon from '../shell/NavIcon';

/**
 * "Download ▾" — Excel or CSV (2026-11-29). `onDownload(format)` builds and
 * saves the file and resolves to how many rows went into it.
 */
export default function DownloadMenu({ label = 'Download', onDownload, disabled = false, align = 'end' }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  async function run(format) {
    setBusy(true);
    try {
      const n = await onDownload(format);
      if (typeof n === 'number') toast.success(`${n.toLocaleString('en')} ${n === 1 ? 'row' : 'rows'} saved to your downloads.`, { title: 'Downloaded' });
    } catch (err) {
      toast.error(messageFor(err), { title: 'The download failed' });
    } finally {
      setBusy(false);
    }
  }

  if (disabled) {
    return (
      <button type="button" className="es-btn es-btn--secondary es-btn--sm" disabled>
        <NavIcon name="download" size={16} /> {label}
      </button>
    );
  }
  return (
    <MoreActions
      align={align}
      srLabel=" — Excel or CSV"
      trigger={(
        <>
          <NavIcon name="download" size={16} /> {busy ? 'Preparing…' : label}
          <NavIcon name="chevronDown" size={14} />
        </>
      )}
      triggerClassName="es-btn es-btn--secondary es-btn--sm"
    >
      <MoreItem icon="grid" onClick={() => run('xlsx')}>Excel (.xlsx)</MoreItem>
      <MoreItem icon="fileText" onClick={() => run('csv')}>CSV (.csv)</MoreItem>
    </MoreActions>
  );
}
