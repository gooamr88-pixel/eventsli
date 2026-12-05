import NavIcon from './shell/NavIcon';

/**
 * Why a recommended event is shown, in the visitor's words (2026-12-05): the
 * reasons the API gives with `sort=recommended` — "3.2 km from you", "You like
 * music", "In Toronto", "Starts soon", "This week". At most two. Nothing is
 * rendered when there are none (an event ranked on quality alone).
 */
const ICONS = { nearby: 'pin', in_city: 'pin', interest: 'heart', soon: 'clock', on_now: 'clock', this_week: 'calendar' };

export default function RecommendationWhy({ reasons }) {
  const list = Array.isArray(reasons) ? reasons.filter((r) => r?.text).slice(0, 2) : [];
  if (!list.length) return null;
  return (
    <p className="es-rec__why">
      <span className="sr-only">Recommended because: </span>
      {list.map((r) => (
        <span key={r.code} className="es-rec__reason">
          <NavIcon name={ICONS[r.code] || 'star'} size={13} />
          {r.text}
        </span>
      ))}
    </p>
  );
}
