// How a member order paid "by card through a gift card" (lib/cardGift.ts) is SHOWN.
// "the zero can be a little confusing at a glance ... let the main
// product order show the gift card order inside it". Display only: the saved orders
// don't change (the gift card order still carries the revenue, the product order's
// total is still 0 with giftCardApplied), so revenue still counts once.
// Pure and client-safe: used by the admin Orders tab and the member's My Orders.

type CardGiftShape = {
  id: string;
  total: number;
  giftCardOrder?: boolean;
  giftCardApplied?: number;
  paidByCard?: { at?: number; sessionId?: string; amount?: number; giftCard?: string; applied?: number };
};

const r2 = (n: number) => Math.round(n * 100) / 100;

/** The part of the order paid by the card-bought gift card (0 if none). */
export function cardGiftPart(o: CardGiftShape): number {
  const c = o.paidByCard;
  return !o.giftCardOrder && c?.giftCard && (c.applied || 0) > 0 ? r2(c.applied || 0) : 0;
}

/** The total to show: what the order cost before that gift card paid it. */
export function shownTotal(o: CardGiftShape): number {
  return r2(o.total + cardGiftPart(o));
}

/** Gift card balance used on the order OTHER than the card-bought gift card. */
export function otherGiftApplied(o: CardGiftShape): number {
  return Math.max(0, r2((o.giftCardApplied || 0) - cardGiftPart(o)));
}

/**
 * Pairs each product order paid this way with its gift card order (same Stripe
 * session). `inside` = product order id -> gift card order; `hidden` = the gift
 * card order ids to leave out of order lists, since they show inside their order.
 */
export function cardGiftPairs<T extends CardGiftShape>(orders: T[]): { inside: Map<string, T>; parentOf: Map<string, T>; hidden: Set<string> } {
  const bySession = new Map<string, T>();
  for (const o of orders) if (o.giftCardOrder && o.paidByCard?.sessionId) bySession.set(o.paidByCard.sessionId, o);
  const inside = new Map<string, T>();
  const parentOf = new Map<string, T>();
  const hidden = new Set<string>();
  for (const o of orders) {
    if (!cardGiftPart(o)) continue;
    const g = bySession.get(o.paidByCard!.sessionId || "");
    if (!g) continue;
    inside.set(o.id, g);
    parentOf.set(g.id, o);
    hidden.add(g.id);
  }
  return { inside, parentOf, hidden };
}
