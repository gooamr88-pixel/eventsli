/**
 * An in-memory stand-in for the Supabase client, for flow tests that run the
 * REAL routers and services over HTTP with no database (2026-12-04, Live Guide
 * review). It understands only the query shapes those code paths use:
 *
 *   from(t).select(cols, { count, head }) · eq neq gt gte lt lte in is not or
 *   order(col, { ascending, nullsFirst }) · range · limit · maybeSingle · single
 *   insert · upsert({ onConflict }) · update · delete · rpc('event_from_prices')
 *
 * Embedded relations in a select (`organizers ( display_name )`) are not
 * resolved: a test stores them on the row itself. A table nobody seeded reads
 * as empty, which is how the fail-soft parts of the code are exercised.
 *
 * This is NOT a substitute for the real-database tests in test/integration —
 * no constraint, trigger, RLS or SQL function runs here. Those tests run in CI
 * against `supabase start`.
 */

function parseValue(v) {
  if (v === 'null') return null;
  if (v === 'true') return true;
  if (v === 'false') return false;
  if (/^".*"$/.test(v)) return v.slice(1, -1).replace(/\\(.)/g, '$1');
  return v;
}

/** "user_id.eq.u1,guest_email.eq.\"a@b.c\"" → [{ col, op, value }] */
function parseOr(expr) {
  const parts = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < expr.length; i += 1) {
    const ch = expr[i];
    if (ch === '\\' && quoted) { cur += ch + expr[i + 1]; i += 1; continue; }
    if (ch === '"') quoted = !quoted;
    if (ch === ',' && !quoted) { parts.push(cur); cur = ''; continue; }
    cur += ch;
  }
  if (cur) parts.push(cur);
  return parts.map((p) => {
    const [col, op, ...rest] = p.split('.');
    return { col, op, value: parseValue(rest.join('.')) };
  });
}

const cmp = (a, b) => {
  if (a === b) return 0;
  const x = Date.parse(a); const y = Date.parse(b);
  if (typeof a === 'string' && typeof b === 'string' && Number.isFinite(x) && Number.isFinite(y) && /\d{4}-\d\d-\d\d/.test(a)) return x - y;
  return a < b ? -1 : 1;
};

function test(row, { col, op, value }) {
  const v = row[col];
  switch (op) {
    case 'eq': return v === value || (v !== null && v !== undefined && String(v) === String(value));
    case 'neq': return !(v === value || String(v) === String(value));
    case 'gt': return v !== null && v !== undefined && cmp(v, value) > 0;
    case 'gte': return v !== null && v !== undefined && cmp(v, value) >= 0;
    case 'lt': return v !== null && v !== undefined && cmp(v, value) < 0;
    case 'lte': return v !== null && v !== undefined && cmp(v, value) <= 0;
    case 'in': return value.map(String).includes(String(v));
    case 'is': return value === null ? v === null || v === undefined : v === value;
    default: throw new Error(`fakeSupabase: unsupported filter ${op}`);
  }
}

function makeFake(seed = {}) {
  const db = {};
  for (const [t, rows] of Object.entries(seed)) db[t] = rows.map((r) => ({ ...r }));
  const table = (t) => { if (!db[t]) db[t] = []; return db[t]; };

  function builder(t) {
    const state = { filters: [], ors: [], nots: [], orders: [], range: null, limit: null, single: null, op: 'select', payload: null, head: false, count: false, onConflict: null, returning: false };
    const q = {
      select(_cols, opts = {}) { if (state.op !== 'select') state.returning = true; state.head = Boolean(opts.head); state.count = Boolean(opts.count); return q; },
      eq(col, value) { state.filters.push({ col, op: 'eq', value }); return q; },
      neq(col, value) { state.filters.push({ col, op: 'neq', value }); return q; },
      gt(col, value) { state.filters.push({ col, op: 'gt', value }); return q; },
      gte(col, value) { state.filters.push({ col, op: 'gte', value }); return q; },
      lt(col, value) { state.filters.push({ col, op: 'lt', value }); return q; },
      lte(col, value) { state.filters.push({ col, op: 'lte', value }); return q; },
      in(col, value) { state.filters.push({ col, op: 'in', value }); return q; },
      is(col, value) { state.filters.push({ col, op: 'is', value }); return q; },
      not(col, op, value) { state.nots.push({ col, op, value }); return q; },
      or(expr) { state.ors.push(parseOr(expr)); return q; },
      order(col, opts = {}) { state.orders.push({ col, asc: opts.ascending !== false, nullsFirst: opts.nullsFirst }); return q; },
      range(from, to) { state.range = [from, to]; return q; },
      limit(n) { state.limit = n; return q; },
      maybeSingle() { state.single = 'maybe'; return q; },
      single() { state.single = 'one'; return q; },
      insert(payload) { state.op = 'insert'; state.payload = payload; return q; },
      upsert(payload, opts = {}) { state.op = 'upsert'; state.payload = payload; state.onConflict = opts.onConflict || 'id'; return q; },
      update(payload) { state.op = 'update'; state.payload = payload; return q; },
      delete() { state.op = 'delete'; return q; },
      then(resolve, reject) { return Promise.resolve().then(run).then(resolve, reject); },
    };

    const matches = (row) => state.filters.every((f) => test(row, f))
      && state.ors.every((group) => group.some((f) => test(row, f)))
      && state.nots.every((f) => !test(row, { col: f.col, op: f.op, value: f.value }));

    function shapeResult(rows) {
      if (state.single === 'maybe') {
        if (rows.length > 1) return { data: null, error: { message: 'multiple rows' } };
        return { data: rows[0] ? { ...rows[0] } : null, error: null };
      }
      if (state.single === 'one') {
        if (rows.length !== 1) return { data: null, error: { message: `expected one row, got ${rows.length}` } };
        return { data: { ...rows[0] }, error: null };
      }
      return { data: rows.map((r) => ({ ...r })), error: null };
    }

    function run() {
      const rows = table(t);
      if (state.op === 'insert') {
        const list = (Array.isArray(state.payload) ? state.payload : [state.payload]).map((r) => ({ ...r }));
        rows.push(...list);
        return state.returning ? shapeResult(list) : { data: null, error: null };
      }
      if (state.op === 'upsert') {
        const list = Array.isArray(state.payload) ? state.payload : [state.payload];
        const keys = state.onConflict.split(',').map((k) => k.trim());
        const out = list.map((p) => {
          const hit = rows.find((r) => keys.every((k) => String(r[k]) === String(p[k])));
          if (hit) { Object.assign(hit, p); return hit; }
          const fresh = { ...p };
          rows.push(fresh);
          return fresh;
        });
        return state.returning ? shapeResult(out) : { data: null, error: null };
      }
      if (state.op === 'update') {
        const hit = rows.filter(matches);
        hit.forEach((r) => Object.assign(r, state.payload));
        return state.returning ? shapeResult(hit) : { data: null, error: null };
      }
      if (state.op === 'delete') {
        const keep = rows.filter((r) => !matches(r));
        const gone = rows.length - keep.length;
        db[t] = keep;
        return { data: null, error: null, count: gone };
      }
      let out = rows.filter(matches);
      for (const o of [...state.orders].reverse()) {
        out = [...out].sort((a, b) => {
          const x = a[o.col]; const y = b[o.col];
          const xn = x === null || x === undefined; const yn = y === null || y === undefined;
          if (xn || yn) {
            if (xn && yn) return 0;
            const nullsFirst = o.nullsFirst ?? !o.asc;
            return (xn ? -1 : 1) * (nullsFirst ? 1 : -1);
          }
          return o.asc ? cmp(x, y) : -cmp(x, y);
        });
      }
      const count = out.length;
      if (state.range) out = out.slice(state.range[0], state.range[1] + 1);
      if (state.limit !== null) out = out.slice(0, state.limit);
      if (state.head) return { data: null, error: null, count };
      return { ...shapeResult(out), ...(state.count ? { count } : {}) };
    }
    return q;
  }

  const rpcs = {
    // The cheapest visible ticket type per event (the real function also skips
    // types that are off sale or sold out; seed accordingly).
    event_from_prices({ p_event_ids: ids }) {
      const out = [];
      for (const id of ids) {
        const prices = table('ticket_tiers').filter((x) => x.event_id === id && !x.is_hidden).map((x) => x.price_cents);
        if (prices.length) out.push({ event_id: id, from_cents: Math.min(...prices) });
      }
      return out;
    },
  };

  return {
    db,
    supabase: {
      from: (t) => builder(t),
      rpc: async (name, args) => (rpcs[name]
        ? { data: rpcs[name](args), error: null }
        : { data: null, error: { message: `fakeSupabase: no rpc ${name}` } }),
    },
  };
}

module.exports = { makeFake, parseOr };
