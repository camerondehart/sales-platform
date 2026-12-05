// Refund amounts on an order ("there should be a way to manually
// issue a refund ... managed thru the member options"). Pure and client-safe:
// used by lib/refunds.ts, the admin order window and the member's history.

type RefundShape = {
  id: string;
  total: number;
  status: string;
  giftCardOrder?: boolean;
  giftCardApplied?: number;
  paidAt?: number;
  paidByCard?: { amount?: number; giftCard?: string; applied?: number; sessionId?: string };
  refunds?: Array<{ amount: number; method: "card" | "offsite"; forOrder?: string; fromCard?: number }>;
};

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Does this order hold a Stripe charge itself? (A member order paid through a card-bought gift card doesn't: its gift card order does.) */
export function holdsCharge(o: RefundShape): boolean {
  return !!o.paidByCard && (!!o.giftCardOrder || !o.paidByCard.giftCard) && (o.paidByCard.amount || 0) > 0;
}

/** Refunded to the card so far. */
export function cardRefunded(o: RefundShape): number {
  return r2((o.refunds || []).filter((r) => r.method === "card").reduce((n, r) => n + r.amount, 0));
}

/** What's left of the Stripe charge that could still go back to the card (before any gift card limit). */
export function cardRefundLeft(o: RefundShape): number {
  return holdsCharge(o) ? Math.max(0, r2((o.paidByCard!.amount || 0) - cardRefunded(o))) : 0;
}

/** Refunds staff noted as done off-site (Venmo, Zelle, cash). */
export function offsiteRefunded(o: RefundShape): number {
  return r2((o.refunds || []).filter((r) => r.method === "offsite").reduce((n, r) => n + r.amount, 0));
}

/** Paid by Venmo, Zelle or cash (no card involved), so a refund can only be noted as done off-site. */
export function offsiteRefundable(o: RefundShape): boolean {
  if (o.paidByCard) return false;
  return ["paid", "completed", "shipped", "picked-up", "cancelled"].includes(o.status) && !!o.paidAt && o.total > 0;
}

/** Most that can still be noted as refunded off-site: what they paid us (not gift card balance) minus what's noted. */
export function offsiteLeft(o: RefundShape): number {
  return offsiteRefundable(o) ? Math.max(0, r2(o.total - offsiteRefunded(o))) : 0;
}

/**
 * Card via gift card: the part of the member order's payment that came off the
 * card-bought gift card and was spent on it (refundable only while the order
 * isn't cancelled: cancelling puts it back on the gift card), minus what was
 * already refunded for it.
 */
export function spentOnOrderLeft(member: RefundShape, giftOrder: RefundShape): number {
  if (member.status === "cancelled") return 0;
  const part = member.paidByCard?.giftCard && !member.giftCardOrder ? member.paidByCard.applied || 0 : 0;
  const done = (giftOrder.refunds || []).filter((r) => r.method === "card" && r.forOrder === member.id).reduce((n, r) => n + (r.amount - (r.fromCard || 0)), 0);
  return Math.max(0, r2(part - done));
}
