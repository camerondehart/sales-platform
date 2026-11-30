/**
 * Product pricing — the single source of truth for what something costs.
 *
 * This module is deliberately free of `fs` and any server-only import, so
 * client components can use it directly. Everything that prices a product —
 * the member gallery, the public shop, and both checkout routes — goes
 * through here, which is what stops the displayed price and the charged
 * price from drifting apart.
 */

export type Promo = { type: "percent" | "bogo"; percent: number };

export type Priced = {
  price: string;
  salePrice?: string;
  promo?: Promo;
  /** The sale price / promo only applies to Local pickup paid in cash (see asCash). */
  cashOnly?: boolean;
  /**
   * A scheduled sitewide sale running right now (lib/siteSales.ts), as a
   * percent off the regular price. Added when products are read, never saved.
   */
  sitePromo?: number;
};

/**
 * A cash-pickup-only product prices at its regular price everywhere, except
 * where the order is Local pickup + Pay cash: those callers price `asCash(p)`.
 * So anything that doesn't know about cash deals can never give one away.
 */
const deal = <T extends Priced>(p: T): Priced => (p.cashOnly ? { price: p.price, sitePromo: p.sitePromo } : p);

/** The product as priced for a Local pickup + Pay cash order (its cash-only sale applies). */
export function asCash<T extends Priced>(p: T): T {
  return p.cashOnly ? { ...p, cashOnly: false } : p;
}

export function parsePrice(price: string): number {
  return parseFloat(String(price).replace(/[^0-9.-]/g, "")) || 0;
}

export function formatMoney(n: number): string {
  return n % 1 === 0 ? `$${n.toFixed(0)}` : `$${n.toFixed(2)}`;
}

/**
 * The most any percentage-off code or deal can take off (2026-11-12):
 * a percentage code per order, a percent sale per unit, BOGO per product in
 * an order, a percent bundle per order, and the "buy N, save X%" rule per
 * order. Fixed-dollar codes, fixed sale prices and set-price bundles are not capped.
 */
export const PERCENT_OFF_CAP = 100;
export const capPercentOff = (amount: number, cap: number = PERCENT_OFF_CAP): number => Math.min(amount, cap);
/** Shown beside a saving that reached the cap, so the customer understands the amount. */
export const CAP_NOTE = ` (max ${formatMoney(PERCENT_OFF_CAP)} off)`;
/** The same note for a member with their own limit. */
export const capNote = (cap: number = PERCENT_OFF_CAP): string => ` (max ${formatMoney(cap)} off)`;

/**
 * Per-member limit for percentage codes: staff can give a
 * member their own dollar limit in Edit member. Blank means the default $100.
 * It only changes the per-order limit on percentage codes; percent sales,
 * BOGO and bundles keep PERCENT_OFF_CAP for everyone.
 */
export function memberCodeCap(member?: { percentCap?: number } | null): number {
  const c = member?.percentCap;
  return typeof c === "number" && Number.isFinite(c) && c >= 0 ? c : PERCENT_OFF_CAP;
}

/** The unit price from the product's own sale (fixed sale price, then percent promo), as before sitewide sales. */
function ownPrice(p: Priced): string {
  if (p.salePrice?.trim()) return p.salePrice.trim();
  if (p.promo?.type === "percent" && p.promo.percent > 0) {
    const full = parsePrice(p.price);
    if (full * (p.promo.percent / 100) > PERCENT_OFF_CAP) return formatMoney(full - PERCENT_OFF_CAP);
    return formatMoney(full * (1 - p.promo.percent / 100));
  }
  return p.price;
}

/**
 * The unit price under a running sitewide sale, or null.
 * Percent off the regular price, at most PERCENT_OFF_CAP off a unit. Products
 * whose own deal is BOGO keep their BOGO instead (no stacking), and the sale
 * only counts when it beats the product's own sale price.
 */
function siteSaleUnit(p: Priced): number | null {
  const pct = Number(p.sitePromo);
  if (!(pct > 0) || p.promo?.type === "bogo") return null;
  const full = parsePrice(p.price);
  if (!(full > 0)) return null;
  const unit = Math.round((full - capPercentOff(full * (Math.min(pct, 100) / 100))) * 100) / 100;
  return unit < parsePrice(ownPrice(p)) ? unit : null;
}

/**
 * The unit price a customer actually pays:
 * a fixed sale price wins, then a percent-off promo, then the regular price;
 * a running sitewide sale replaces that when it's cheaper for the customer.
 */
export function effectivePrice(product: Priced): string {
  const p = deal(product);
  const site = siteSaleUnit(p);
  return site !== null ? formatMoney(site) : ownPrice(p);
}

/**
 * Quantity-based discount for a cart line (currently BOGO), on top of the
 * line's unit price. No stacking: BOGO is worked out on the
 * regular price and the line gets whichever is better, BOGO or its sale
 * price, so this is only what BOGO saves beyond the sale price (often 0).
 */
export function lineDiscount(product: Priced, quantity: number): number {
  const p = deal(product);
  if (p.promo?.type === "bogo" && p.promo.percent > 0 && quantity >= 2) {
    const reg = parsePrice(p.price);
    const bogo = capPercentOff(Math.round(Math.floor(quantity / 2) * reg * (p.promo.percent / 100) * 100) / 100);
    const sale = Math.max(0, reg - parsePrice(effectivePrice(p))) * quantity;
    return Math.max(0, Math.round((bogo - sale) * 100) / 100);
  }
  return 0;
}

/** Is the unit price itself reduced? (BOGO is not — it's a quantity deal.) */
export function onSale(product: Priced): boolean {
  const p = deal(product);
  return !!p.salePrice?.trim() || (p.promo?.type === "percent" && p.promo.percent > 0) || siteSaleUnit(p) !== null;
}

/** Whole-number percent off the unit price, or null when there's no saving. */
export function discountPercent(product: Priced): number | null {
  const p = deal(product);
  if (!onSale(p)) return null;
  const was = parsePrice(p.price);
  const now = parsePrice(effectivePrice(p));
  if (was <= 0 || now <= 0 || now >= was) return null;
  const pct = Math.round(((was - now) / was) * 100);
  return pct > 0 ? pct : null;
}

/** Short human label for a promo, e.g. "BOGO 50% off". */
export function promoLabel(product: Priced): string | null {
  const p = deal(product);
  if (siteSaleUnit(p) !== null) return `${p.sitePromo}% off`;
  if (p.promo?.type === "bogo" && p.promo.percent > 0) return `BOGO ${p.promo.percent}% off`;
  if (p.promo?.type === "percent" && p.promo.percent > 0) return `${p.promo.percent}% off`;
  return null;
}

/**
 * The cash-pickup deal on a cash-only product, e.g. "$32 cash at pickup" or
 * "BOGO 50% off, cash at pickup". Null when the product has no cash-only deal.
 */
export function cashDeal(p: Priced): string | null {
  if (!p.cashOnly) return null;
  const c = asCash(p);
  // Only a deal when cash pickup is cheaper than what everyone pays (a sitewide sale can match it).
  if (onSale(c) && parsePrice(effectivePrice(c)) < parsePrice(effectivePrice(p))) return `${effectivePrice(c)} cash at pickup`;
  if (c.promo?.type === "bogo" && c.promo.percent > 0) return `BOGO ${c.promo.percent}% off, cash at pickup`;
  return null;
}
