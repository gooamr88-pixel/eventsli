'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useApi } from '../../hooks/useApi';
import { PageHeader } from '../../components/ui/Page';
import { Segmented } from '../../components/ui/Filters';
import { Loading, ErrorNotice, Notice } from '../../components/Feedback';

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * Admin › Discovery (2026-12-05).
 *
 * How the event lists perform, so the recommended order can be tuned on real
 * behaviour and the free-listing cap can be watched (backend
 * services/discoveryMetrics.js, docs/DISCOVERY-QUALITY.md):
 *
 *   READINGS       plain sentences: is the cap hurting people who want free
 *                  events, are free events they open buried, how often the
 *                  cap changes a list.
 *   BY LIST        each list (homepage recommended, homepage feed, /events,
 *                  search, the app) in each order: shown, opened, bought.
 *   FREE vs PAID   who opens what, split by visitors who showed an interest
 *                  in free events and everybody else, in each order.
 *   WEIGHTS        each version of the weights (Settings › Free listings in
 *                  discovery) and how it did; and which parts of the score go
 *                  with a click.
 * ─────────────────────────────────────────────────────────────────────────────
 */
const PERIODS = [
  { value: '7', label: '7 days' },
  { value: '30', label: '30 days' },
  { value: '90', label: '90 days' },
];

const SURFACE_LABEL = {
  home_recommended: 'Homepage · Recommended for you',
  home_feed: 'Homepage · event feed',
  events: '/events',
  search: '/events search',
  tonight: 'Tonight',
  app_home: 'App · Home',
  app_explore: 'App · Explore',
};
const KIND_LABEL = { listing: 'Free listings', free_ticketed: 'Free ticketed events', paid: 'Paid events' };
const PART_LABEL = { quality: 'Quality', location: 'Location', timing: 'Timing', interest: 'Interests' };

const n = (v) => Number(v || 0);
const pct = (num, den) => (n(den) > 0 ? `${((n(num) / n(den)) * 100).toFixed(1)}%` : '—');
const int = (v) => n(v).toLocaleString();

export default function Discovery() {
  const [days, setDays] = useState('30');
  const { data, error, loading, reload } = useApi(`/admin/discovery/report?days=${days}`);

  return (
    <div className="fx-stack gap-6">
      <PageHeader
        eyebrow="Events"
        title="Discovery"
        lede="What the event lists show, what people open and what they buy — to tune the recommended order and to check that the cap on free listings is not hiding them from people who want them."
        actions={<Segmented label="Period" options={PERIODS} value={days} onChange={setDays} />}
      />

      {loading && <Loading variant="stats" rows={4} />}
      {error && <ErrorNotice error={error} onRetry={reload} />}
      {data && <Report data={data} />}
    </div>
  );
}

function Report({ data }) {
  const surfaces = data.surfaces || [];
  const kinds = data.kinds || [];
  const versions = data.versions || [];
  const lift = data.lift || null;
  const totals = surfaces.reduce((t, s) => ({
    impressions: t.impressions + n(s.impressions), clicks: t.clicks + n(s.clicks), purchases: t.purchases + n(s.purchases),
  }), { impressions: 0, clicks: 0, purchases: 0 });
  const current = data.current;

  return (
    <>
      <section className="es-statgrid" aria-label="Totals">
        <Stat label="Visitors (random ids)" value={int(data.sessions)} />
        <Stat label="Interested in free events" value={int(data.freeSessions)} />
        <Stat label="Events shown" value={int(totals.impressions)} />
        <Stat label="Opened" value={`${int(totals.clicks)} · ${pct(totals.clicks, totals.impressions)}`} />
        <Stat label="Bought after opening" value={`${int(totals.purchases)} · ${pct(totals.purchases, totals.clicks)}`} />
      </section>

      <section className="fx-stack gap-3" aria-labelledby="disc-readings">
        <h2 id="disc-readings" className="text-lg font-semibold text-ink">Readings</h2>
        {(data.verdicts || []).length === 0 && <p className="text-sm text-muted">Nothing to read yet.</p>}
        {(data.verdicts || []).map((v) => (
          <Notice key={v.key} tone={v.tone === 'warning' ? 'warning' : v.tone === 'good' ? 'info' : 'neutral'}>
            <p>{v.text}</p>
          </Notice>
        ))}
      </section>

      <section className="fx-stack gap-3" aria-labelledby="disc-lists">
        <h2 id="disc-lists" className="text-lg font-semibold text-ink">By list</h2>
        <Table
          head={['List', 'Order', 'Shown', 'Opened', 'Open rate', 'Bought', 'Of opened']}
          rows={surfaces.map((s) => [
            SURFACE_LABEL[s.surface] || s.surface,
            s.sort === 'recommended' ? 'Recommended' : 'Date',
            int(s.impressions), int(s.clicks), pct(s.clicks, s.impressions), int(s.purchases), pct(s.purchases, s.clicks),
          ])}
          empty="No list has reported anything in this period."
        />
      </section>

      <section className="fx-stack gap-3" aria-labelledby="disc-free">
        <h2 id="disc-free" className="text-lg font-semibold text-ink">Free and paid events</h2>
        <p className="text-sm text-muted">
          “Interested in free events” means the visitor opened a free listing or a free ticketed event at least once in the period.
          If they open free events much less in Recommended order than in Date order, the cap may be keeping free events out of their sight.
        </p>
        <Table
          head={['Visitors', 'Events', 'Order', 'Shown', 'Opened', 'Open rate', 'Avg place shown', 'Avg place opened']}
          rows={[...kinds]
            .sort((a, b) => (Number(b.free_interested) - Number(a.free_interested)) || String(a.kind_of_event).localeCompare(b.kind_of_event) || String(a.sort).localeCompare(b.sort))
            .map((k) => [
              k.free_interested ? 'Interested in free' : 'Everyone else',
              KIND_LABEL[k.kind_of_event] || k.kind_of_event,
              k.sort === 'recommended' ? 'Recommended' : 'Date',
              int(k.impressions), int(k.clicks), pct(k.clicks, k.impressions),
              k.avg_shown_position ?? '—', k.avg_click_position ?? '—',
            ])}
          empty="Nothing yet."
        />
        <CapTable cap={data.cap || []} />
      </section>

      <section className="fx-stack gap-3" aria-labelledby="disc-weights">
        <h2 id="disc-weights" className="text-lg font-semibold text-ink">Weights</h2>
        {current && (
          <p className="text-sm text-muted">
            In force now: <b className="text-ink">{current.version}</b> — quality {Math.round(current.weights.quality * 100)}%,
            location {Math.round(current.weights.location * 100)}%, timing {Math.round(current.weights.timing * 100)}%,
            interests {Math.round(current.weights.interest * 100)}%; “soon” fades over {current.tuning.timingDays} days,
            “near” counts half at {current.tuning.distanceKm} km; free listings at most {Math.round(current.share * 100)}% of the top.{' '}
            <Link href="/admin/settings" className="es-lp-link">Change in Settings</Link>
          </p>
        )}
        <Table
          head={['Version', 'In use', 'Shown', 'Opened', 'Open rate', 'Bought', 'Of opened']}
          rows={versions.map((v) => [
            v.version,
            `${String(v.first_seen).slice(0, 10)} → ${String(v.last_seen).slice(0, 10)}`,
            int(v.impressions), int(v.clicks), pct(v.clicks, v.impressions), int(v.purchases), pct(v.purchases, v.clicks),
          ])}
          empty="No recommended list has been shown in this period."
        />
        {lift && n(lift.impressions) > 0 && (
          <>
            <p className="text-sm text-muted">
              Which parts of the score go with a click: each part’s average over everything shown, and over what was then opened.
              A part that is clearly higher for opened events is one people respond to; consider giving it more weight.
            </p>
            <Table
              head={['Part', 'Everything shown', 'What was opened', 'Difference']}
              rows={Object.keys(PART_LABEL).map((k) => {
                const all = lift[`${k}_all`];
                const clicked = lift[`${k}_clicked`];
                const diff = all !== null && all !== undefined && clicked !== null && clicked !== undefined ? (n(clicked) - n(all)).toFixed(3) : '—';
                return [PART_LABEL[k], all ?? '—', clicked ?? '—', diff];
              })}
              empty=""
            />
          </>
        )}
      </section>
    </>
  );
}

function CapTable({ cap }) {
  if (!cap.length) return <p className="text-sm text-muted">The cap has not been counted yet in this period.</p>;
  return (
    <Table
      head={['Where', 'Answers', 'Changed by the cap', 'Free listings in the first places, without the cap', 'With the cap']}
      rows={cap.map((c) => [
        c.scope === 'tonight' ? 'Tonight' : 'Recommended lists',
        int(c.responses), `${int(c.capped)} · ${pct(c.capped, c.responses)}`, int(c.listings_before), int(c.listings_after),
      ])}
      empty=""
    />
  );
}

function Stat({ label, value }) {
  return (
    <div className="es-stat">
      <span className="es-stat__label">{label}</span>
      <span className="es-stat__value">{value}</span>
    </div>
  );
}

function Table({ head, rows, empty }) {
  if (!rows.length) return empty ? <p className="text-sm text-muted">{empty}</p> : null;
  return (
    <div className="es-table-wrap fx-scroll-x">
      <table className="es-table">
        <thead><tr>{head.map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>{r.map((cell, j) => <td key={head[j]}>{cell}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
