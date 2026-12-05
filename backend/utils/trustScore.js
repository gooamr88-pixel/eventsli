/**
 * HOST TRUST (2026-12-05) — a 0–100 score from a host's own record. Pure.
 *
 * Admin approval of every listing does not scale, so the platform needs to
 * know which hosts have earned less scrutiny and which need more. The score
 * is built only from things that already happened on Eventsli:
 *
 *   + events an admin approved or that went live and stayed up
 *   + real paid orders (people actually bought)
 *   + payouts set up with Stripe (Stripe has verified who they are)
 *   + time: an account that has been around a while
 *   − events rejected (recently counts more)
 *   − events suspended or taken down by us
 *   − content reports an admin upheld
 *
 * A new account starts at 30 ("new"), not 0: new is not bad, it is unknown.
 * A banned host is 0. The levels:
 *
 *   risky        < 20   more review: lower app limits, flagged in the queue
 *   new          20–49
 *   established  50–69
 *   trusted      ≥ 70   fewer limits; may skip the queue IF an admin turns on
 *                       app_listings.auto_publish_trusted (off by default)
 *
 * Every point comes with a reason a reviewer can read.
 */

const LEVELS = Object.freeze([
  { level: 'risky', below: 20 },
  { level: 'new', below: 50 },
  { level: 'established', below: 70 },
  { level: 'trusted', below: Infinity },
]);

const TRUSTED_AT = 70;

/**
 * @param {object} f
 * @param {boolean} [f.banned]
 * @param {number} [f.accountAgeDays]
 * @param {number} [f.published]       events that went live and were not taken down
 * @param {number} [f.rejectedRecent]  rejected in the last 180 days
 * @param {number} [f.rejectedOlder]
 * @param {number} [f.suspended]       suspended or rejected after going live
 * @param {number} [f.reportsUpheld]
 * @param {number} [f.paidOrders]
 * @param {boolean} [f.payoutsEnabled]
 * @returns {{score:number, level:string, reasons:string[]}}
 */
function computeTrust(f = {}) {
  if (f.banned) return { score: 0, level: 'risky', reasons: ['The account is banned.'] };
  const n = (v) => (Number.isFinite(Number(v)) ? Math.max(0, Number(v)) : 0);
  const reasons = [];
  let score = 30;

  const published = n(f.published);
  if (published) {
    const plus = Math.min(25, published * 5);
    score += plus;
    reasons.push(`+${plus}: ${published} event${published === 1 ? '' : 's'} published`);
  }
  const orders = n(f.paidOrders);
  if (orders) {
    const plus = Math.min(15, Math.floor(orders / 10) + (orders >= 1 ? 3 : 0));
    score += plus;
    reasons.push(`+${plus}: ${orders} paid order${orders === 1 ? '' : 's'}`);
  }
  if (f.payoutsEnabled) {
    score += 10;
    reasons.push('+10: payouts verified by Stripe');
  }
  const days = n(f.accountAgeDays);
  const agePlus = Math.min(10, Math.floor(days / 30) * 2);
  if (agePlus) {
    score += agePlus;
    reasons.push(`+${agePlus}: account ${Math.floor(days)} days old`);
  }
  if (days < 1) {
    score -= 5;
    reasons.push('−5: account made today');
  }

  const recent = n(f.rejectedRecent);
  if (recent) {
    const minus = recent * 10;
    score -= minus;
    reasons.push(`−${minus}: ${recent} event${recent === 1 ? '' : 's'} rejected in the last 6 months`);
  }
  const older = n(f.rejectedOlder);
  if (older) {
    const minus = Math.min(10, older * 3);
    score -= minus;
    reasons.push(`−${minus}: ${older} older rejection${older === 1 ? '' : 's'}`);
  }
  const suspended = n(f.suspended);
  if (suspended) {
    const minus = suspended * 25;
    score -= minus;
    reasons.push(`−${minus}: ${suspended} event${suspended === 1 ? '' : 's'} taken down by Eventsli`);
  }
  const upheld = n(f.reportsUpheld);
  if (upheld) {
    const minus = upheld * 20;
    score -= minus;
    reasons.push(`−${minus}: ${upheld} content report${upheld === 1 ? '' : 's'} upheld`);
  }

  score = Math.max(0, Math.min(100, Math.round(score)));
  return { score, level: levelFor(score), reasons };
}

function levelFor(score) {
  if (score === null || score === undefined || !Number.isFinite(Number(score))) return 'new';
  return LEVELS.find((l) => Number(score) < l.below).level;
}

/**
 * The app's limits for a host at this level (utils/appListings.js LIMITS are
 * the 'new' and 'established' values). Trusted hosts get room; risky ones less.
 */
function limitsFor(level, base) {
  if (level === 'trusted') return { ...base, NEW_PER_DAY: base.NEW_PER_DAY * 2, WAITING: base.WAITING + 2, LIVE: base.LIVE * 2 };
  if (level === 'risky') return { ...base, NEW_PER_DAY: 2, WAITING: 1, LIVE: 3 };
  return base;
}

module.exports = { computeTrust, levelFor, limitsFor, TRUSTED_AT, LEVELS };
