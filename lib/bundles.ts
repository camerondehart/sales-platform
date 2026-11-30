/**
 * Mix-and-match bundles — cart pricing shared by the browser (cart preview)
 * and the server (what is actually charged). No server-only imports here.
 *
 * A bundle is a set of products with quantities, e.g. Sacred Immunity +
 * Revive + Thrive + Harmony capsules, one of each, 20% off.
 *
 * Rules:
 *  - Applies once per FULL set in the cart. 2 full sets → applied twice.
 *    A partial set gets nothing.
 *  - Percent bundles take the percent off the REGULAR prices; "set price"
 *    bundles charge that price for the set. Either way a set only applies
 *    when it beats the items' own sale prices (no stacking).
 *  - When bundles overlap, the cart gets whichever combination of full sets
 *    saves the customer the most (the best bundle wins).
 *  - Units in a bundle don't also get BOGO or the cart-wide "buy N, save X%"
 *    rule: that rule counts and discounts only the items outside bundles.
 *  - Percentage savings are capped at $100 (PERCENT_OFF_CAP in lib/pricing.ts):
 *    each percent bundle per order, BOGO per product, and the cart rule.
 *  - One discount per item, the best one: see priceCart. Loyalty points
 *    only pay for items with no discount (fullPriceLeft).
 *
 * With no bundles in play, the result is exactly the old calculation.
 */

import { PERCENT_OFF_CAP, capPercentOff, effectivePrice, lineDiscount, parsePrice, type Priced } from "./pricing";

export type BundleItem = { productId: string; qty: number };
export type Bundle = {
  id: string;
  name: string;
  items: BundleItem[];
  /** percent: `value`% off the set. price: the set costs `value` dollars. */
  type: "percent" | "price";
  value: number;
  startsAt?: number;
  endsAt?: number;
  active: boolean;
  createdAt: number;
  updatedAt: number;
};

export type CartLine = { product: Priced & { id: string }; quantity: number };
export type CartRule = { enabled: boolean; minItems: number; percent: number } | null;

/** `capped`: a percent bundle that reached the $100 cap (only set when true). */
export type AppliedBundle = { id: string; name: string; sets: number; savings: number; capped?: true };

export type CartPricing = {
  /** Sum of unit price × quantity (sale prices included). */
  subtotal: number;
  /** BOGO savings (on units outside bundles). */
  promoSavings: number;
  bundles: AppliedBundle[];
  bundleSavings: number;
  /** Items the cart-wide rule looked at (outside bundles). */
  ruleItems: number;
  ruleSavings: number;
  /** What the discount code saves beyond the prices above (0 when the cart's own deals beat it). */
  codeSavings: number;
  /** promo + bundle + rule savings (NOT the code: add codeSavings). */
  discount: number;
  /** A code was given, but the cart's own deals (or the rule) save more, so it isn't used. */
  codeBeaten?: true;
  /** A percentage code reached its limit ($100, or the member's own). */
  codeCapped?: true;
  /**
   * What the items with NO discount at all cost (no sale, BOGO, bundle, rule or
   * code). Loyalty points can only pay for these (points are a
   * discount too, so they never stack either).
   */
  fullPriceLeft: number;
  /** A BOGO product / the cart rule reached the $100 cap (only set when true). */
  promoCapped?: true;
  ruleCapped?: true;
};

const r2 = (n: number) => Math.round(n * 100) / 100;

export function bundleLive(b: Bundle, now = Date.now()): boolean {
  return b.active && (!b.startsAt || b.startsAt <= now) && (!b.endsAt || b.endsAt > now) && b.items.length >= 2;
}

/** Savings for ONE full set, given unit prices. */
export function setSavings(b: Bundle, unit: (productId: string) => number): { cost: number; savings: number } {
  const cost = r2(b.items.reduce((n, i) => n + unit(i.productId) * i.qty, 0));
  const savings = b.type === "percent" ? r2(cost * (Math.min(90, Math.max(0, b.value)) / 100)) : r2(Math.max(0, cost - Math.max(0, b.value)));
  return { cost, savings };
}

/**
 * A discount code as the cart sees it: `percentage` takes `value`% off (at most
 * `cap` per order, default PERCENT_OFF_CAP), `fixed` takes `value` dollars off.
 */
export type CartCode = { type: "percentage" | "fixed"; value: number; cap?: number };

/**
 * One discount per item, the best one ("a member shouldn't
 * be able to stack discounts, period. It should just take the best of"):
 *  - Each item gets ONE of: its sale price (own sale or sitewide sale), its
 *    BOGO, a bundle, the "buy N, save X%" rule, or the discount code, whichever
 *    saves the customer the most. Bundles, the rule and codes are worked out on
 *    REGULAR prices, so nothing ever comes off a price that's already reduced.
 *  - An order uses the code OR the cart rule, never both (the better one).
 *  - The code and the rule go to the items they beat; items whose own sale
 *    is better keep it. A fixed-dollar code comes off those items too, up to
 *    what they cost.
 *  - Amounts are shown as what each deal saves beyond the item prices shown
 *    (the sale prices), so subtotal − savings is always the total.
 * Loyalty points are a discount too: they only pay for the
 * items left with no discount at all (`fullPriceLeft`). Gift card balance is
 * payment and works after this, as before.
 */
export function priceCart(lines: CartLine[], bundles: Bundle[], rule: CartRule, now = Date.now(), code: CartCode | null = null): CartPricing {
  return planCart(lines, bundles, rule, now, code);
}

type OfferRow = { line: number; capacity: number; own: number };
type OfferPlan = { gain: number; taken: Map<number, number>; reachedLimit: boolean };
/**
 * Hand an order-wide offer (the code or the rule) to the lines it beats, so the
 * customer saves the most. `capacity`: what it could take off that line on
 * regular prices; `own`: what the line's own deal saves (given up if the offer
 * takes the line); `limit`: the most the offer can take off in all. Carts are
 * small, so every choice of lines is tried; a huge cart uses a quick plan.
 */
function placeOffer(rows: OfferRow[], limit: number): OfferPlan {
  const useful = rows.filter((r) => Math.min(limit, r.capacity) - r.own > 0.004);
  const build = (pick: OfferRow[]): OfferPlan => {
    // Lines with no deal of their own take it first; what's left goes to the rest.
    let left = limit;
    let gain = 0;
    const taken = new Map<number, number>();
    for (const r of pick.slice().sort((x, y) => x.own - y.own || x.line - y.line)) {
      const absorbed = r2(Math.min(left, r.capacity));
      taken.set(r.line, absorbed);
      left = r2(left - absorbed);
      gain = r2(gain + absorbed - r.own);
    }
    return { gain, taken, reachedLimit: left <= 0.004 };
  };
  let best = build([]);
  const consider = (pick: OfferRow[]) => {
    const p = build(pick);
    if (p.gain > best.gain + 0.004) best = p;
  };
  if (useful.length <= 12) {
    for (let m = 1; m < 1 << useful.length; m++) consider(useful.filter((_, k) => m & (1 << k)));
  } else {
    // Quick plan: lines with no deal first, then the biggest gains, adding while it helps.
    const sorted = useful.slice().sort((x, y) => (x.own > 0.004 ? 1 : 0) - (y.own > 0.004 ? 1 : 0) || y.capacity - y.own - (x.capacity - x.own));
    const pick: OfferRow[] = [];
    for (const r of sorted) {
      const tryIt = build([...pick, r]);
      if (tryIt.gain > build(pick).gain + 0.004) pick.push(r);
    }
    consider(pick);
  }
  // A line the offer took but left nothing for gives its deal back.
  for (const [line, absorbed] of Array.from(best.taken.entries())) if (absorbed <= 0) best.taken.delete(line);
  return best;
}

function planCart(lines: CartLine[], bundles: Bundle[], rule: CartRule, now: number, code: CartCode | null): CartPricing {
  const unitOf = new Map<string, number>();
  const regOf = new Map<string, number>();
  const have = new Map<string, number>();
  const shareOf = new Map<string, number>(); // what one unit's own deal saves (sale + BOGO), for choosing bundles
  let subtotal = 0;
  for (const l of lines) {
    const unit = parsePrice(effectivePrice(l.product));
    const reg = Math.max(unit, parsePrice(l.product.price));
    unitOf.set(l.product.id, unit);
    regOf.set(l.product.id, reg);
    have.set(l.product.id, (have.get(l.product.id) || 0) + l.quantity);
    subtotal += unit * l.quantity;
    const own = (reg - unit) * l.quantity + lineDiscount(l.product, l.quantity);
    shareOf.set(l.product.id, l.quantity > 0 ? own / l.quantity : 0);
  }
  const reg = (id: string) => regOf.get(id) ?? 0;
  const share = (id: string) => shareOf.get(id) ?? 0;
  const saleShare = (id: string) => Math.max(0, reg(id) - (unitOf.get(id) ?? 0));

  // Pick the combination of full sets that saves the customer the most.
  // A set is priced from REGULAR prices and only counts what it saves beyond
  // the items' own deals (no stacking). Carts are small, so this tries the
  // combinations (bounded); if a cart is ever huge it falls back to "best
  // bundle first, then the next best".
  const live = bundles
    .filter((b) => bundleLive(b, now) && b.items.every((i) => unitOf.has(i.productId) && i.qty >= 1))
    .map((b) => ({
      b,
      per: setSavings(b, reg).savings,
      // Own deals a set gives up: all of them (to choose), the sale prices (to show, as the subtotal has them).
      forgo: r2(b.items.reduce((n, i) => n + share(i.productId) * i.qty, 0)),
      forgoSale: r2(b.items.reduce((n, i) => n + saleShare(i.productId) * i.qty, 0)),
    }))
    .filter((x) => x.per - x.forgo > 0.004)
    .sort((a, b) => b.per - b.forgo - (a.per - a.forgo) || a.b.createdAt - b.b.createdAt || (a.b.id < b.b.id ? -1 : 1));
  const maxSets = (b: Bundle, left: Map<string, number>) => Math.min(...b.items.map((i) => Math.floor((left.get(i.productId) || 0) / i.qty)));
  const take = (b: Bundle, n: number, left: Map<string, number>) => {
    const next = new Map(left);
    for (const i of b.items) next.set(i.productId, (next.get(i.productId) || 0) - i.qty * n);
    return next;
  };
  // What n sets of bundle k save beyond the items' own deals: a percent bundle
  // saves at most $100 per order (set-price bundles are not capped).
  const gross = (k: number, n: number) => (live[k].b.type === "percent" ? capPercentOff(r2(live[k].per * n)) : r2(live[k].per * n));
  const saved = (k: number, n: number) => r2(gross(k, n) - live[k].forgo * n);
  const shown = (k: number, n: number) => r2(gross(k, n) - live[k].forgoSale * n);
  let bestTotal = -1;
  let bestPlan: number[] = [];
  let budget = 20_000;
  const leaves: Array<{ plan: number[]; total: number }> = [];
  const search = (k: number, left: Map<string, number>, plan: number[], total: number) => {
    if (budget-- <= 0) return;
    if (k === live.length) {
      if (leaves.length < 5_000) leaves.push({ plan: plan.slice(), total });
      if (total > bestTotal + 0.001) {
        bestTotal = total;
        bestPlan = plan.slice();
      }
      return;
    }
    for (let n = maxSets(live[k].b, left); n >= 0; n--) {
      plan.push(n);
      search(k + 1, n ? take(live[k].b, n, left) : left, plan, r2(total + saved(k, n)));
      plan.pop();
    }
  };
  search(0, have, [], 0);
  if (budget <= 0) {
    // Search cut short: also try greedy (best per-set saving first) and keep the better.
    let left = new Map(have);
    const greedy = live.map(({ b }) => {
      const n = Math.max(0, maxSets(b, left));
      if (n) left = take(b, n, left);
      return n;
    });
    const greedyTotal = r2(greedy.reduce((t, n, k) => t + saved(k, n), 0));
    if (greedyTotal > bestTotal) bestPlan = greedy;
  }
  // Price the cart for one choice of bundle sets: the rest get their own deal,
  // the code or the rule (whichever saves more).
  const evaluate = (plan: number[]): CartPricing => {
    const remaining = new Map(have);
    const applied: AppliedBundle[] = [];
    live.forEach(({ b, per }, k) => {
      const n = plan[k] || 0;
      if (n <= 0 || saved(k, n) <= 0) return;
      for (const i of b.items) remaining.set(i.productId, (remaining.get(i.productId) || 0) - i.qty * n);
      const hitCap = b.type === "percent" && r2(per * n) >= PERCENT_OFF_CAP;
      applied.push({ id: b.id, name: b.name, sets: n, savings: shown(k, n), ...(hitCap ? { capped: true as const } : {}) });
    });
    const bundleSavings = r2(applied.reduce((n, a) => n + a.savings, 0));

    // The units outside bundles: their own deal (sale price, or BOGO when better).
    const covered = new Map<string, number>();
    for (const [id, q] of Array.from(have.entries())) covered.set(id, q - (remaining.get(id) || 0));
    type Out = { line: number; q: number; reg: number; saleOff: number; bogo: number; bogoCapped: boolean };
    const outside: Out[] = [];
    lines.forEach((l, idx) => {
      const t = Math.min(l.quantity, covered.get(l.product.id) || 0);
      covered.set(l.product.id, (covered.get(l.product.id) || 0) - t);
      const q = l.quantity - t;
      if (q <= 0) return;
      const r = reg(l.product.id);
      const bogo = lineDiscount(l.product, q);
      const pct = l.product.promo?.type === "bogo" ? l.product.promo.percent : 0;
      outside.push({ line: idx, q, reg: r, saleOff: r2((r - (unitOf.get(l.product.id) ?? r)) * q), bogo, bogoCapped: bogo > 0 && Math.floor(q / 2) * r * (pct / 100) >= PERCENT_OFF_CAP });
    });
    const outsideItems = outside.reduce((n, o) => n + o.q, 0);

    // The code OR the cart rule (whichever saves more), each only on the items it beats.
    const rows = (pct: number | null) =>
      outside.map((o) => ({ line: o.line, capacity: r2(pct === null ? o.reg * o.q : o.reg * o.q * (Math.min(100, Math.max(0, pct)) / 100)), own: r2(o.saleOff + o.bogo) }));
    const ruleOn = !!rule && rule.enabled && rule.percent > 0 && outsideItems >= rule.minItems;
    const rulePlan = ruleOn ? placeOffer(rows(rule!.percent), PERCENT_OFF_CAP) : null;
    const codeCap = code ? (code.type === "percentage" ? (typeof code.cap === "number" && code.cap >= 0 ? code.cap : PERCENT_OFF_CAP) : Math.max(0, code.value)) : 0;
    const codePlan = code && code.value > 0 ? placeOffer(rows(code.type === "percentage" ? code.value : null), codeCap) : null;
    const useCode = !!codePlan && codePlan.gain > 0 && codePlan.gain >= (rulePlan?.gain || 0);
    const offer = useCode ? codePlan : rulePlan && rulePlan.gain > 0 ? rulePlan : null;

    // Shown amounts: an offer's amount is what it saves beyond the item's shown
    // (sale) price; BOGO on lines the offer took doesn't apply.
    let promo = 0;
    let promoCapped = false;
    let offerSavings = 0;
    let fullPriceLeft = 0;
    for (const o of outside) {
      const absorbed = offer?.taken.get(o.line);
      if (absorbed !== undefined) {
        offerSavings += absorbed - o.saleOff;
      } else {
        promo += o.bogo;
        if (o.bogoCapped) promoCapped = true;
        if (o.saleOff <= 0.004 && o.bogo <= 0.004) fullPriceLeft += o.reg * o.q;
      }
    }
    promo = r2(promo);
    offerSavings = r2(offerSavings);
    const ruleSavings = offer && !useCode ? offerSavings : 0;
    const codeSavings = useCode ? offerSavings : 0;

    return {
      subtotal,
      promoSavings: promo,
      bundles: applied,
      bundleSavings,
      ruleItems: outsideItems,
      ruleSavings,
      codeSavings,
      fullPriceLeft: r2(fullPriceLeft),
      discount: r2(promo + bundleSavings + ruleSavings),
      ...(promoCapped ? { promoCapped: true as const } : {}),
      ...(ruleSavings > 0 && rulePlan?.reachedLimit ? { ruleCapped: true as const } : {}),
      ...(useCode && code?.type === "percentage" && codePlan!.reachedLimit ? { codeCapped: true as const } : {}),
      ...(code && !useCode ? { codeBeaten: true as const } : {}),
    };
};

  // The bundles that save the most on their own, unless giving some up lets
  // the code or the rule save more: then the best few bundle choices (and none)
  // are tried in full.
  const offerPossible = !!code || (!!rule && rule.enabled && rule.percent > 0);
  if (!offerPossible || !live.length) return evaluate(bestPlan);
  const candidates = [bestPlan, live.map(() => 0), ...leaves.sort((x, y) => y.total - x.total).slice(0, 40).map((l) => l.plan)];
  const savedOf = (p: CartPricing) => p.discount + p.codeSavings;
  let best = evaluate(candidates[0]);
  for (const plan of candidates.slice(1)) {
    const p = evaluate(plan);
    if (savedOf(p) > savedOf(best) + 0.004) best = p;
  }
  return best;
}

/** "Add Revive and Thrive to get 20% off the set" — closest bundle the cart is working towards. */
export function nextBundleHint(lines: CartLine[], bundles: Bundle[], names: Map<string, string>, now = Date.now()): string | null {
  const have = new Map<string, number>();
  for (const l of lines) have.set(l.product.id, (have.get(l.product.id) || 0) + l.quantity);
  let best: { b: Bundle; missing: string[] } | null = null;
  for (const b of bundles) {
    if (!bundleLive(b, now)) continue;
    const inCart = b.items.filter((i) => (have.get(i.productId) || 0) > 0).length;
    if (inCart === 0) continue;
    const missing = b.items.filter((i) => (have.get(i.productId) || 0) < i.qty).map((i) => names.get(i.productId) || "");
    if (missing.length === 0 || missing.some((m) => !m)) continue;
    if (!best || missing.length < best.missing.length) best = { b, missing };
  }
  if (!best) return null;
  const list = best.missing.length === 1 ? best.missing[0] : `${best.missing.slice(0, -1).join(", ")} and ${best.missing[best.missing.length - 1]}`;
  return `Add ${list} to complete the ${best.b.name} bundle (${bundleOfferLabel(best.b)}).`;
}

export function bundleOfferLabel(b: Pick<Bundle, "type" | "value">): string {
  return b.type === "percent" ? `${b.value}% off the set` : `set price $${b.value % 1 === 0 ? b.value.toFixed(0) : b.value.toFixed(2)}`;
}
