'use client';

import { useEffect } from 'react';
import { trackClick, trackImpressions } from '../lib/discoveryTrack';

/**
 * The /events grid, reporting what it showed and what was opened from it
 * (lib/discoveryTrack, 2026-12-05). The cards stay server-rendered: they are
 * passed in as children, each `<li>` carrying `data-ev-id` and `data-ev-pos`.
 * `events` is only `{ id, slug }` per card, in order.
 */
export default function TrackedGrid({ surface, sort, context, events, className, children }) {
  const key = events.map((e) => e.id).join(',');
  useEffect(() => {
    if (events.length) trackImpressions({ surface, sort, context, events });
    // Once per set of cards shown.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, surface, sort]);

  function onClickCapture(e) {
    const li = e.target.closest?.('[data-ev-id]');
    if (!li) return;
    const position = Number(li.getAttribute('data-ev-pos'));
    const event = events.find((x) => x.id === li.getAttribute('data-ev-id'));
    if (event) trackClick({ surface, sort, context, event, position });
  }

  return <ul className={className} onClickCapture={onClickCapture}>{children}</ul>;
}
