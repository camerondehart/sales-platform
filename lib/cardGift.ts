// Pay by card for member orders: "For member products, let's
// have an option to 'pay by card' which then will purchase a gift card rounded
// to the nearest $5 up for the total cost of the member product order, and then
// apply that gift card to the member order."
//
// The member pays Stripe for a gift card worth the order total rounded UP to
// the next whole $5 (lib/cardPay.ts giftCardCharge). When Stripe's signed
// webhook confirms it (kind "member_gift"):
//   1. a gift card order is saved, already Completed and paid by card (this is
//      the money that came in, so it is the revenue, like any gift card sale),
//   2. the gift card is made out to the member, active, in their account,
//   3. the order's total comes off that card like any gift card balance at
//      checkout (giftCardApplied, under the order's gift hold), the order is
//      marked Paid with paidByCard, and what's left stays on the card.
// No bonus credit (it's a way to pay, not a gift card sale) and no gift emails.
// Safe to receive twice: one card per Stripe session, and an order already
// paid by this session is left alone. If the order can't take it (cancelled,
// already paid, or its total went up), the card keeps the whole amount and
// staff are told.

import crypto from "crypto";
import { addOrder, getOrderById, getOrders, updateOrder, type Order } from "./orders";
import { addCardGiftCard, allGiftCards, spendFromCard, unspendFromCard, type GiftCard } from "./giftCards";
import { giftMoney } from "./giftCardRules";

const r2 = (n: number) => Math.round(n * 100) / 100;

export type CardGiftResult =
  | { kind: "unknown" }
  | { kind: "duplicate"; order: Order }
  | { kind: "applied"; order: Order; card: GiftCard; amount: number; applied: number; left: number }
  | { kind: "kept"; order: Order; card: GiftCard; amount: number; why: string };

export async function payOrderByCardGift(s: { id?: unknown; amount_total?: unknown; payment_intent?: unknown; metadata?: { orderId?: unknown } ; client_reference_id?: unknown }): Promise<CardGiftResult> {
  const orderId = String(s.metadata?.orderId || s.client_reference_id || "");
  const sessionId = String(s.id || "");
  const order = orderId ? await getOrderById(orderId) : null;
  if (!order || !sessionId) return { kind: "unknown" };
  if (order.paidByCard?.sessionId === sessionId) return { kind: "duplicate", order };

  const amount = r2(Number(s.amount_total) / 100);
  const ref = order.id.slice(-6).toUpperCase();
  const now = Date.now();
  const paymentIntent = typeof s.payment_intent === "string" ? s.payment_intent : undefined;
  const paid = { at: now, sessionId, paymentIntent, amount };

  // 1–2. The gift card and the gift card order behind it (one per session).
  let card = (await allGiftCards()).find((c) => c.cardSession === sessionId);
  if (!card) {
    const existing = (await getOrders()).find((o) => o.giftCardOrder && o.paidByCard?.sessionId === sessionId);
    const giftOrder =
      existing ||
      (await addOrder({
        userId: order.userId,
        userName: order.userName,
        userEmail: order.userEmail,
        items: [{ productId: "gift-card", productName: `Gift card paid by card for order #${ref}`, price: giftMoney(amount), quantity: 1 }],
        shippingMethod: "pickup",
        shippingCost: 0,
        subtotal: amount,
        total: amount,
        isInquiry: false,
        status: "completed",
        paidAt: now,
        completedAt: now,
        paymentMethod: "invoice",
        source: "member",
        giftCardOrder: true,
        paidByCard: paid,
      }));
    card = (await addCardGiftCard({ sessionId, amount, orderId: giftOrder.id, user: { id: order.userId, name: order.userName, email: order.userEmail }, ref })).card;
  }

  // 3. Pay the order from it.
  const due = r2(order.total);
  const why =
    order.status === "cancelled" ? "the order was cancelled"
    : order.status !== "pending" ? `the order was already ${order.status}`
    : order.paidByCard ? "the order was already paid by card"
    : !(due > 0) ? "the order had nothing left to pay"
    : card.balance + 0.001 < due ? `the order's total is now ${giftMoney(due)}, more than the card`
    : "";
  if (why) {
    // Record the payment on the order so staff see it, but leave its status alone.
    const kept = (await updateOrder(order.id, { paidByCard: { ...paid, giftCard: card.code, applied: 0 } }).catch(() => null)) || order;
    return { kind: "kept", order: kept, card, amount, why };
  }
  const hold = order.giftHold || `hold_${now}_${crypto.randomBytes(4).toString("hex")}`;
  if (!(await spendFromCard(card.id, due, hold, `Paid order #${ref}`, order.id))) {
    return { kind: "kept", order, card, amount, why: "the card's balance couldn't be used" };
  }
  const updated = await updateOrder(order.id, {
    status: "paid",
    paidAt: now,
    total: 0,
    giftCardApplied: r2((order.giftCardApplied || 0) + due),
    giftHold: hold,
    paidByCard: { ...paid, giftCard: card.code, applied: due },
  }).catch(() => null);
  if (!updated) {
    await unspendFromCard(card.id, due, hold, order.id).catch(() => {});
    throw new Error("couldn't save the order");
  }
  return { kind: "applied", order: updated, card: { ...card, balance: r2(card.balance - due) }, amount, applied: due, left: r2(card.balance - due) };
}
