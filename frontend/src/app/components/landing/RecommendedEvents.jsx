'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';

import EventCard from '../EventCard';
import CardRail from './CardRail';
import NavIcon from '../shell/NavIcon';
import { get } from '../../utils/apiClient';
import { readSavedCity } from './nearbyModel';
import { savePrefer } from '../../lib/recommendations';
import { trackClick, trackImpressions } from '../../lib/discoveryTrack';
import RecommendationWhy from '../RecommendationWhy';

/**
 * ─────────────────────────────────────────────────────────────────────────────
 * "Recommended for you" (owner, 2026-12-05) — the recommended order on the
 * homepage, beside the date-ordered feed, which stays as it is.
 *
 * What it ranks with, all of it in the request URL (the public list is
 * cached per URL and never reads who is asking):
 *   · the kinds of events this person books and saves, when signed in
 *     (GET /me/interests);
 *   · the city they chose under "Near you" in this browser, if any;
 *   · quality and timing for everybody.
 * Each card says WHY it is here ("You like music", "In Toronto", "This week").
 *
 * Loads after the page, never holds it up, and leaves the section out when
 * there is nothing to recommend.
 * ─────────────────────────────────────────────────────────────────────────────
 */
const LIMIT = 8;

export default function RecommendedEvents() {
  const [state, setState] = useState({ phase: 'loading' });
  const tracked = useRef(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      let prefer = [];
      try {
        const mine = await get('/me/interests', { noRedirect: true });
        prefer = Array.isArray(mine?.categories) ? mine.categories : [];
      } catch { /* signed out: quality, timing and place only */ }
      savePrefer(prefer);
      const city = readSavedCity();
      const context = {
        ...(prefer.length ? { prefer: prefer.join(',') } : {}),
        ...(city?.city ? { nearCity: city.city } : {}),
        ...(city?.country ? { nearCountry: city.country } : {}),
      };
      const query = new URLSearchParams({ sort: 'recommended', limit: String(LIMIT), withPrivate: 'false', ...context });
      try {
        const rows = await get(`/public/events?${query}`, { noRedirect: true });
        if (cancelled) return;
        setState({ phase: 'done', events: Array.isArray(rows) ? rows : [], context, personal: prefer.length > 0, city: city?.city || null });
      } catch {
        if (!cancelled) setState({ phase: 'failed' });
      }
    })();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (state.phase !== 'done' || tracked.current || !state.events.length) return;
    tracked.current = true;
    trackImpressions({ surface: 'home_recommended', sort: 'recommended', context: state.context, events: state.events });
  }, [state]);

  // Nothing to show, or the list could not load: the section is left out —
  // the date-ordered feed below is the page's own list.
  if (state.phase === 'failed' || (state.phase === 'done' && state.events.length === 0)) return null;

  const basis = state.phase !== 'done' ? null : [
    state.personal ? 'what you book and save' : null,
    state.city ? `events in ${state.city}` : null,
    'what is coming up soon',
  ].filter(Boolean);

  return (
    <section className="es-band es-rec fx-section fx-section--tight-bottom" aria-labelledby="rec-title">
      <div className="fx-container fx-container--xl">
        <div className="es-lp-head">
          <div>
            <h2 id="rec-title" className="es-lp-title es-lp-title--bar">Recommended for you</h2>
            {basis && (
              <p className="es-lp-lede">
                Picked from {basis.length > 1 ? `${basis.slice(0, -1).join(', ')} and ${basis[basis.length - 1]}` : basis[0]}.
              </p>
            )}
          </div>
          <Link href="/events?sort=recommended" className="es-lp-link">
            See all recommended <NavIcon name="arrow" size={16} />
          </Link>
        </div>

        {state.phase === 'loading' ? (
          <ul className="es-lp-cards" aria-busy="true" aria-label="Finding events for you">
            {[0, 1, 2, 3].map((n) => <li key={n} className="es-skeleton es-lp-cards__ghost" />)}
          </ul>
        ) : (
          <CardRail label="Recommended events" pageSize={4}>
            {state.events.map((event, i) => (
              <li
                key={event.id}
                className="es-rec__item"
                onClickCapture={() => trackClick({ surface: 'home_recommended', sort: 'recommended', context: state.context, event, position: i })}
              >
                <EventCard event={event} />
                <RecommendationWhy reasons={event.recommended?.reasons} />
              </li>
            ))}
          </CardRail>
        )}
      </div>
    </section>
  );
}
