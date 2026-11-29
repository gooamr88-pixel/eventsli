'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { get, post } from '../../../../../utils/apiClient';
import { messageFor, describeError } from '../../../../../utils/errors';
import { useModal } from '../../../../../hooks/useModal';
import { useAiQuota } from '../../../../../hooks/useAiQuota';
import NavIcon from '../../../../../components/shell/NavIcon';
import SeatMapCanvas from '../../../../../components/seating/SeatMapCanvas';
import { planToMap } from '../../../../../components/seating/imageImport';
import { tierPalette } from '../../../../../components/venue/venueModel';
import { seatLabels } from '../../../../../components/seating/seatNumbering';
import { keepKey, keptWhen, readKept, writeKept } from '../../../../../utils/localKeep';
import { QuotaDots } from '../../../new/ai/AiParts';
import { POSTER_ACCEPT, preparePoster } from '../../../new/ai/posterImage';
import ReadingProgress from './ReadingProgress';

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * "Import from a picture" in the Venue Builder (owner, 2026-11-19: "upload the
 * image of a seating map and AI apply it exactly").
 *
 * Choose a picture → the AI measures every table, seat, area, wall and door
 * (one Seating Designer use) → `planToMap` places them at the picture's own
 * proportions → the organizer sees the picture and the rebuilt map side by
 * side → Apply puts it into the unsaved draft as ONE undo step.
 *
 * The result is kept in this browser per event (like the designer's plan): it
 * cost a daily draft, and closing the dialog must not mean paying again.
 *
 * `library` (2026-11-24): the venue map library's console reads a venue's
 * seating chart with the same dialog — `{ start, job(id), applyLabel }`. It
 * has no event and no daily drafts (a super admin's reading), so the quota
 * is not shown or checked.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export default function ImageImportDialog({
  eventId, replacing, blocked = null, onApply, onClose, library = null,
  // The event's ticket types: the picture's seat colours are matched to them
  // before applying (theatre plans, 2026-11-28). None in the map library.
  tiers = [],
}) {
  const ref = useRef(null);
  const input = useRef(null);
  const { quota: organizerQuota, setQuota } = useAiQuota();
  const quota = library ? null : organizerQuota;
  const startPath = library ? library.start : `/ai/events/${eventId}/seating-plan/from-image`;
  const jobPath = (jobId) => (library ? library.job(jobId) : `/ai/events/${eventId}/seating-plan/jobs/${jobId}`);
  const key = keepKey('seating-image', library ? 'venue-library' : eventId);
  const [kept] = useState(() => readKept(key, { maxAgeDays: 14 }));
  const [picture, setPicture] = useState(null);
  const [notes, setNotes] = useState('');
  const [plan, setPlan] = useState(() => kept?.plan || null);
  const [madeAt, setMadeAt] = useState(() => kept?.at || null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => { ref.current?.focus(); }, []);
  useModal(ref, () => { if (!busy) onClose(); }, { stopEscape: true });

  // The picture's seat colours → the event's ticket types: { "#rrggbb": tierId }.
  const [colourTiers, setColourTiers] = useState({});
  const map = useMemo(() => (plan ? planToMap(plan, { colourTiers }) : null), [plan, colourTiers]);
  const preview = useMemo(() => {
    if (!map) return null;
    const tables = map.tables.map((t, i) => ({ ...t, id: `img-${i}`, canBookWhole: false }));
    // Two colours alternate, as the seat dots usually do in a printed plan;
    // a theatre row shows the picture's own colours and seat numbers.
    const palette = tierPalette([{ id: 'a', priceCents: 2 }, { id: 'b', priceCents: 1 }], [], map.look);
    const seats = tables.flatMap((t) => {
      const labels = seatLabels(t);
      return Array.from({ length: t.seatCount }, (_, n) => ({
        id: `${t.id}-${n}`, tableId: t.id, number: labels[n], index: n + 1, available: true,
        tierId: t.pictureColours ? null : n % 2 ? 'b' : 'a',
        colour: t.pictureColours?.[n] || null,
      }));
    });
    return { tables, seats, seatFill: (s) => s.colour || palette.get(s.tierId) || null };
  }, [map]);

  const exhausted = quota && quota.remaining < 1;
  const visionOff = quota && quota.enabled && quota.poster === false;

  async function choose(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    try { setPicture(await preparePoster(file)); } catch (err) { setError(err); }
  }

  // When the reading started (ReadingProgress counts from it); and whether
  // the dialog is still open, so a poll never lands on an unmounted dialog.
  const [startedAt, setStartedAt] = useState(0);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  /**
   * THE READING RUNS IN THE BACKGROUND (2026-11-19). The upload answers at
   * once with a job id; the result is fetched every 3 s, for up to 2.5
   * minutes (the server's own ceiling is under 2). A whole floor plan took
   * Gemini past the 60 s production allows a single request. A brief network
   * drop does not end the wait: three in a row do.
   */
  async function waitForJob(jobId) {
    const started = Date.now();
    let misses = 0;
    while (alive.current && Date.now() - started < 150_000) {
      await new Promise((r) => { setTimeout(r, 3_000); });
      if (!alive.current) return null;
      try {
        const job = await get(jobPath(jobId), { noRedirect: true });
        misses = 0;
        if (job.status === 'done') return job;
      } catch (err) {
        if (err?.code !== 'NETWORK' || (misses += 1) >= 3) throw err;
      }
    }
    if (!alive.current) return null;
    throw Object.assign(new Error('The map is taking too long to read. Try again in a few minutes. Unfinished readings never use a daily draft.'), { code: 'AI_UNAVAILABLE' });
  }

  async function read() {
    if (!picture || busy || exhausted) return;
    setBusy(true);
    setStartedAt(Date.now());
    setError(null);
    try {
      const started = await post(startPath, {
        requestId: crypto.randomUUID(),
        image: { mimeType: 'image/jpeg', data: picture.dataUrl },
        ...(notes.trim() ? { notes: notes.trim() } : {}),
      }, { noRedirect: true });
      // A server from before the background job answers with the plan itself.
      const data = started.jobId ? await waitForJob(started.jobId) : started;
      if (!data) return;
      setPlan(data.plan);
      setMadeAt(new Date().toISOString());
      writeKept(key, { plan: data.plan });
      if (data.quota) setQuota(data.quota);
    } catch (err) {
      setError(err);
      if (err?.code === 'AI_QUOTA_EXHAUSTED') setQuota((q) => ({ ...(q || {}), remaining: 0 }));
    } finally {
      if (alive.current) setBusy(false);
    }
  }

  const r = map?.report;

  return (
    <div className="es-backdrop" onPointerDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="es-import-title" className="es-backdrop__panel es-tpldialog es-imgimport">
        <div className="fx-row items-center gap-2">
          <span className="es-ai-design__orb" aria-hidden="true"><NavIcon name="image" size={18} /></span>
          <h2 id="es-import-title" className="text-lg">Import a seating map from a picture</h2>
        </div>

        {blocked ? (
          <>
            <p className="es-ai-later"><NavIcon name="info" size={15} /> {blocked}</p>
            <div className="fx-row justify-end"><button type="button" className="es-btn es-btn--primary" onClick={onClose}>OK</button></div>
          </>
        ) : (
          <>
            <p className="text-sm text-muted">
              Upload a floor plan or seating chart: a drawing, a screenshot or a clear photo. Your map is rebuilt from it,
              table by table, and you can check it side by side before applying.
            </p>

            <div className="es-imgimport__panes">
              <div className="es-imgimport__pane">
                <span className="es-imgimport__caption">Your picture</span>
                {picture ? (
                  // While it is read, a beam sweeps the picture: the work is
                  // happening ON it, and this is where the eye already is.
                  <div className="es-imgimport__frame" data-scanning={busy ? 'true' : undefined}>
                    {/* eslint-disable-next-line @next/next/no-img-element -- a local data: URL, never fetched */}
                    <img src={picture.dataUrl} alt="The seating map you chose" className="es-imgimport__img" />
                    {busy && <span className="es-imgimport__beam" aria-hidden="true" />}
                  </div>
                ) : (
                  <button type="button" className="es-imgimport__drop" onClick={() => input.current?.click()} disabled={busy}>
                    <NavIcon name="image" size={28} />
                    <b>Choose a picture</b>
                    <small>JPEG, PNG or WebP. Straight-on and uncropped reads best.</small>
                  </button>
                )}
                <input ref={input} type="file" accept={POSTER_ACCEPT} className="sr-only" onChange={choose} tabIndex={-1} aria-label="Seating map picture" />
                {picture && (
                  <button type="button" className="es-btn es-btn--ghost es-btn--sm" onClick={() => input.current?.click()} disabled={busy}>Choose another</button>
                )}
              </div>

              <div className="es-imgimport__pane">
                <span className="es-imgimport__caption">
                  Rebuilt map{madeAt && plan ? ` · read ${keptWhen(madeAt)}` : ''}
                </span>
                {busy ? (
                  <ReadingProgress startedAt={startedAt} />
                ) : preview ? (
                  <SeatMapCanvas
                    // A new reading is a new map: framed afresh even if the
                    // last one was zoomed (the map no longer re-frames itself
                    // once moved).
                    key={madeAt || 'kept'}
                    className="h-[24rem]"
                    tables={preview.tables} seats={preview.seats} zones={map.zones} world={map.world} look={map.look}
                    seatFill={preview.seatFill} showcase purchaseMode="seat_only" onSelectSeat={() => {}}
                  />
                ) : (
                  <div className="es-imgimport__empty">The map appears here once the picture is read.</div>
                )}
              </div>
            </div>

            {/* The result as figures, not a paragraph of instructions (owner,
                2026-11-19: "why prompts appear"). */}
            {r && !busy && (
              <div className="fx-stack gap-2" role="status">
                <ul className="es-imgimport__stats" aria-label="What was read">
                  {(r.tables > 0 || !r.rows) && <li><b className="es-nums">{r.tables}</b> table{r.tables === 1 ? '' : 's'}</li>}
                  {r.rows > 0 && <li><b className="es-nums">{r.rows}</b> row{r.rows === 1 ? '' : 's'}</li>}
                  {map.sections?.length > 0 && <li><b className="es-nums">{map.sections.length}</b> section{map.sections.length === 1 ? '' : 's'}</li>}
                  <li><b className="es-nums">{r.seats.toLocaleString('en')}</b> seats</li>
                  <li><b className="es-nums">{r.areas}</b> area{r.areas === 1 ? '' : 's'}</li>
                  <li><b className="es-nums">{r.walls}</b> wall{r.walls === 1 ? '' : 's'}</li>
                  {r.doors > 0 && <li><b className="es-nums">{r.doors}</b> door{r.doors === 1 ? '' : 's'}</li>}
                </ul>
                {/* THE PICTURE'S SEAT COLOURS → TICKET TYPES (2026-11-28): each
                    colour the rows are drawn in, matched to one of this
                    event's types. A row takes its commonest; seats of another
                    colour get their own type. */}
                {r.colours?.length > 0 && tiers.length > 0 && (
                  <div className="es-imgimport__colours">
                    <span className="text-sm font-medium text-ink">Seat colours in the picture</span>
                    <ul aria-label="Match each colour to a ticket type">
                      {r.colours.slice(0, 8).map(({ color, seats }) => (
                        <li key={color}>
                          <span className="es-imgimport__swatch" style={{ background: color }} aria-hidden="true" />
                          <span className="es-nums text-sm text-muted">{seats.toLocaleString('en')} seats</span>
                          <label className="sr-only" htmlFor={`colour-${color}`}>Ticket type for the {color} seats</label>
                          <select
                            id={`colour-${color}`} className="es-input es-input--dense"
                            value={colourTiers[color] || ''}
                            onChange={(e) => setColourTiers((m) => ({ ...m, [color]: e.target.value || undefined }))}
                          >
                            <option value="">Choose later</option>
                            {tiers.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                          </select>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {(r.cut > 0 || r.guessed?.length > 0) && (
                  <p className="es-ai-later">
                    <NavIcon name="info" size={15} />
                    {r.cut ? ` ${r.cut} more tables did not fit: a map holds 400.` : ''}
                    {r.guessed?.length ? ` Check the seats at ${r.guessed.slice(0, 6).join(', ')}${r.guessed.length > 6 ? ` and ${r.guessed.length - 6} more` : ''}: no number was printed, so they have 4.` : ''}
                  </p>
                )}
              </div>
            )}

            <label className="fx-stack fx-stack--sm">
              <span className="text-sm font-medium text-ink">Notes (optional)</span>
              <input className="es-input" maxLength={500} value={notes} disabled={busy}
                placeholder="Anything the picture doesn’t show" onChange={(e) => setNotes(e.target.value)} />
            </label>

            {error && (
              <p role="alert" className="text-sm text-danger">
                {describeError(error).title}. {messageFor(error)}
                {/* Why every AI provider failed (the API's own code, e.g.
                    AI_TIMEOUT or AI_REQUEST_REJECTED): "did not answer in
                    time" is said for all of them, so support needs this. */}
                {error.meta?.reason && <span className="fx-break block text-xs text-subtle">Reason: {error.meta.reason}</span>}
              </p>
            )}
            {visionOff && <p className="es-ai-later"><NavIcon name="info" size={15} /> Reading pictures is switched off right now.</p>}
            {replacing && plan && (
              <p className="es-ai-later"><NavIcon name="info" size={15} /> Applying replaces the tables and areas on your map. Undo brings them back, and nothing is saved until Save map.</p>
            )}

            <div className="fx-row fx-row--between flex-wrap items-center gap-3">
              {library ? <span /> : exhausted ? <span className="text-sm text-muted">No AI drafts left today</span> : <QuotaDots quota={quota} />}
              <div className="fx-row flex-wrap gap-2">
                <button type="button" className="es-btn es-btn--ghost" onClick={onClose} disabled={busy}>Cancel</button>
                <button type="button" className="es-btn es-btn--secondary" onClick={read} disabled={!picture || busy || exhausted || visionOff}>
                  {busy ? <><span className="es-ai-spin" aria-hidden="true" /> Reading…</> : <><NavIcon name="sparkle" size={16} /> {plan ? 'Read again' : 'Read the map'}</>}
                </button>
                <button type="button" className="es-btn es-btn--primary" disabled={!map || busy} onClick={() => onApply(map)}>
                  {library?.applyLabel || 'Apply to my map'}
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
