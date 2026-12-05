// Refunds ("lets think about issuing refunds, partial refunds,
// etc. there should be a way to manually issue a refund, managed thru the member
// options"; and for member orders paid by card through a gift card, a cancel
// popup: "whether that gift card is credited back into their account, or if its
// refunded").
//
// Card payments go back to the same card through Stripe's refund API (one plain
// HTTPS call, like lib/cardPay.ts), full or partial, never more than was charged
// (Stripe refuses that too). The refund is kept on the order that holds the
// Stripe charge (`refunds`), the customer is emailed, and the caller writes the
// Activity log entry.
//
// Gift card orders paid by card: a refund first takes the same amount off what's
// still unspent on that order's cards, so the money is never both refunded and
// still spendable. A member order paid by card through a gift card can also have
// the part that was spent on it refunded (a partial refund on that order), while
// it isn't cancelled.
//
// Venmo, Zelle and cash can't be refunded from here: staff refund those
// themselves and note it ("offsite"), which records it on the order.

import crypto from "crypto";
import { Resend } from "resend";
import { getOrderById, getOrders, updateOrder, type Order, type OrderRefund } from "./orders";
import { allGiftCards, putBackRefund, takeForRefund, unspentFor } from "./giftCards";
import { cardRefundLeft, cardRefunded, holdsCharge, offsiteLeft, offsiteRefundable, offsiteRefunded, spentOnOrderLeft } from "./refundView";
import { stripeKey, toCents } from "./cardPay";
import { escapeHtml } from "./invoiceEmail";
import { customerReplyTo } from "./replyTo";
import { brand } from "./brand";

const r2 = (n: number) => Math.round(n * 100) / 100;
const money = (n: number) => `$${n.toFixed(2)}`;

function apiBase(): string {
  return (process.env.STRIPE_API_BASE || "https://api.stripe.com").replace(/\/$/, "");
}

export type RefundPlan = {
  kind: "card" | "offsite" | "none";
  /** The order staff opened. */
  orderId: string;
  /** The order that holds the Stripe charge (card refunds). */
  chargeId?: string;
  /** Card via gift card: the member order (the gift card order's pair). */
  memberId?: string;
  charged: number;
  refunded: number;
  /** Most that can be refunded now. */
  max: number;
  /** Gift card orders: what's still unspent on the cards it paid for. */
  unspent?: number;
  /** Card via gift card: what was spent on the member order and can still be refunded. */
  spentOnOrder?: number;
  refunds: OrderRefund[];
  why?: string;
};

/** The member order and its card-bought gift card order (paired by Stripe session), from either one. */
async function pairOf(o: Order): Promise<{ member?: Order; gift?: Order }> {
  const sid = o.paidByCard?.sessionId;
  if (!sid) return {};
  if (!o.giftCardOrder && o.paidByCard?.giftCard) {
    const gift = (await getOrders()).find((x) => x.giftCardOrder && x.paidByCard?.sessionId === sid);
    return { member: o, gift };
  }
  if (o.giftCardOrder) {
    const member = (await getOrders()).find((x) => !x.giftCardOrder && x.paidByCard?.sessionId === sid && x.paidByCard?.giftCard);
    return { member, gift: o };
  }
  return {};
}

/** What can be refunded on this order, and how. */
export async function refundPlan(orderId: string): Promise<RefundPlan | null> {
  const o = await getOrderById(orderId);
  if (!o) return null;
  const pair = await pairOf(o);
  const charge = pair.gift || (holdsCharge(o) ? o : undefined);
  if (o.paidByCard && !charge) {
    return { kind: "none", orderId, charged: 0, refunded: 0, max: 0, refunds: [], why: "The card payment's gift card order wasn't found." };
  }
  if (charge) {
    const charged = r2(charge.paidByCard?.amount || 0);
    const left = cardRefundLeft(charge);
    let max = left;
    let unspent: number | undefined;
    let spentOnOrder: number | undefined;
    if (charge.giftCardOrder) {
      unspent = unspentFor(await allGiftCards(), charge.id);
      spentOnOrder = pair.member ? spentOnOrderLeft(pair.member, charge) : 0;
      max = Math.min(left, r2(unspent + spentOnOrder));
    }
    return {
      kind: "card",
      orderId,
      chargeId: charge.id,
      memberId: pair.member?.id,
      charged,
      refunded: cardRefunded(charge),
      max: r2(max),
      unspent,
      spentOnOrder,
      refunds: charge.refunds || [],
      why: max > 0 ? undefined : left <= 0 ? "Everything charged to the card has been refunded." : "Nothing left to refund: the gift card has been spent.",
    };
  }
  if (offsiteRefundable(o)) {
    const max = offsiteLeft(o);
    return { kind: "offsite", orderId, charged: r2(o.total), refunded: offsiteRefunded(o), max, refunds: o.refunds || [], why: max > 0 ? undefined : "The whole payment is already noted as refunded." };
  }
  return { kind: "none", orderId, charged: 0, refunded: 0, max: 0, refunds: o.refunds || [], why: o.paidAt ? "Nothing was paid on this order to refund." : "This order hasn't been paid." };
}

/** The Stripe payment behind a Checkout session (older orders may not have it saved). */
async function paymentIntentOf(o: Order): Promise<string | null> {
  if (o.paidByCard?.paymentIntent) return o.paidByCard.paymentIntent;
  const sid = o.paidByCard?.sessionId;
  if (!sid) return null;
  try {
    const r = await fetch(`${apiBase()}/v1/checkout/sessions/${encodeURIComponent(sid)}`, { headers: { Authorization: `Bearer ${stripeKey()}` }, cache: "no-store" });
    const d = (await r.json().catch(() => ({}))) as { payment_intent?: string | { id?: string } };
    const pi = typeof d.payment_intent === "string" ? d.payment_intent : d.payment_intent?.id;
    return r.ok && pi ? pi : null;
  } catch {
    return null;
  }
}

/** Ask Stripe to send `amount` back to the card. */
async function stripeRefund(paymentIntent: string, amount: number, refundId: string, order: Order): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const key = stripeKey();
  if (!key) return { ok: false, error: "Card payments aren't set up (no Stripe key), so nothing can be refunded from here." };
  const body = new URLSearchParams({
    payment_intent: paymentIntent,
    amount: String(toCents(amount)),
    reason: "requested_by_customer",
    "metadata[orderId]": order.id,
    "metadata[ref]": order.id.slice(-6).toUpperCase(),
    "metadata[refundId]": refundId,
  }).toString();
  try {
    const r = await fetch(`${apiBase()}/v1/refunds`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/x-www-form-urlencoded", "Idempotency-Key": `fp_${refundId}` },
      body,
      cache: "no-store",
    });
    const d = (await r.json().catch(() => ({}))) as { id?: string; status?: string; error?: { message?: string } };
    if (!r.ok || !d.id || d.status === "failed" || d.status === "canceled") {
      console.error("[refund] Stripe refused", r.status, d.error?.message);
      return { ok: false, error: `Stripe didn't make the refund${d.error?.message ? `: ${d.error.message}` : ""}. Nothing was refunded.` };
    }
    return { ok: true, id: d.id };
  } catch (err) {
    console.error("[refund] Stripe unreachable", err);
    return { ok: false, error: "Stripe couldn't be reached. Nothing was refunded; try again in a minute." };
  }
}

export function refundEmailHtml(o: Order, amount: number, full: boolean, giftNote?: string): string {
  const first = escapeHtml((o.userName || "").split(/\s+/)[0] || "there");
  const ref = o.id.slice(-6).toUpperCase();
  return `<!DOCTYPE html><html><head><meta charset="UTF-8"></head>
  <body style="font-family: 'Optima', 'Helvetica Neue', sans-serif; background: #f9f9f8; padding: 20px; color: #61676d;">
    <div style="max-width: 560px; margin: 0 auto; background: white; border-radius: 8px; overflow: hidden;">
      <div style="background: #85ba45; padding: 20px 24px; color: white;">
        <h1 style="margin: 0; font-family: 'Libre Baskerville', Georgia, serif; font-style: italic; font-weight: 400; font-size: 1.5rem;">Your refund is on its way</h1>
        <p style="margin: 8px 0 0; opacity: 0.85;">Order ref ${ref}</p>
      </div>
      <div style="padding: 24px;">
        <p style="margin: 0 0 1rem; line-height: 1.6;">Hi ${first}, we&rsquo;ve refunded <strong>${money(amount)}</strong> to the card you paid with${full ? "" : " (a partial refund)"}.</p>
        ${giftNote ? `<p style="margin: 0 0 1rem; line-height: 1.6;">${escapeHtml(giftNote)}</p>` : ""}
        <p style="margin: 0 0 1rem; line-height: 1.6;">It usually shows on your statement within 5 to 10 business days, depending on your bank.</p>
        <div style="margin-top: 2rem; font-size: 0.8rem; color: #81858b; border-top: 1px solid #abaeb2; padding-top: 1rem;">
          Questions? Just reply to this email.
        </div>
      </div>
    </div>
  </body></html>`;
}

async function emailCustomer(o: Order, amount: number, full: boolean, giftNote?: string): Promise<boolean> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey || !/\S+@\S+\.\S+/.test(o.userEmail || "")) return false;
  try {
    const r = await new Resend(apiKey).emails.send({
      from: process.env.INQUIRY_FROM_EMAIL || "onboarding@resend.dev",
      to: o.userEmail,
      reply_to: customerReplyTo(),
      subject: `Your refund of ${money(amount)} (Ref ${o.id.slice(-6).toUpperCase()})`,
      html: refundEmailHtml(o, amount, full, giftNote),
    });
    return !r.error;
  } catch (err) {
    console.error("[refund] customer email", err);
    return false;
  }
}

export type RefundResult =
  | { ok: true; refund: OrderRefund; plan: RefundPlan; emailed: boolean; note: string }
  | { ok: false; error: string; plan?: RefundPlan | null };

/**
 * Issue a refund on an order (card: through Stripe; offsite: noted only).
 * `amount` in dollars; `onCancel` = from cancelling with "Refund to their card"
 * (the emptied gift card is voided as "refunded").
 */
export async function issueRefund(args: { orderId: string; amount: number; reason?: string; by: string; onCancel?: boolean }): Promise<RefundResult> {
  const plan = await refundPlan(args.orderId);
  if (!plan) return { ok: false, error: "Order not found." };
  const amount = r2(Number(args.amount));
  if (!(amount > 0)) return { ok: false, error: "Enter an amount above $0.", plan };
  if (plan.kind === "none") return { ok: false, error: plan.why || "This order can't be refunded.", plan };
  if (amount > plan.max + 0.001) return { ok: false, error: plan.max > 0 ? `At most ${money(plan.max)} can be refunded on this order.` : plan.why || "Nothing left to refund.", plan };
  const reason = String(args.reason || "").trim().slice(0, 200) || undefined;
  const id = `rf_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
  const now = Date.now();

  if (plan.kind === "offsite") {
    const fresh = await getOrderById(plan.orderId);
    if (!fresh) return { ok: false, error: "Order not found." };
    const refund: OrderRefund = { id, at: now, amount, method: "offsite", reason, by: args.by };
    const saved = await updateOrder(fresh.id, { refunds: [...(fresh.refunds || []), refund] }).catch(() => null);
    if (!saved) return { ok: false, error: "The refund note couldn't be saved. Try again in a minute.", plan };
    return { ok: true, refund, plan: (await refundPlan(args.orderId)) || plan, emailed: false, note: `Noted ${money(amount)} refunded off-site on order ${fresh.id.slice(-6).toUpperCase()}${reason ? ` (${reason})` : ""}` };
  }

  const charge = await getOrderById(plan.chargeId!);
  if (!charge) return { ok: false, error: "The card payment's order wasn't found.", plan };
  const pi = await paymentIntentOf(charge);
  if (!pi) return { ok: false, error: "Stripe's payment for this order wasn't found, so it can't be refunded from here. Refund it in the Stripe dashboard.", plan };

  // Gift card orders: the unspent card balance goes first, so it can't be spent and refunded both.
  let fromCard = 0;
  let cardsTouched: string[] = [];
  if (charge.giftCardOrder) {
    fromCard = r2(Math.min(amount, plan.unspent || 0));
    if (fromCard > 0) {
      const took = await takeForRefund(charge.id, fromCard, id, !!args.onCancel);
      if (!took.ok) return { ok: false, error: `The gift card's balance just changed (${money(took.unspent)} unspent now). Check it and try again.`, plan };
      cardsTouched = took.cards;
    }
  }
  const sent = await stripeRefund(pi, amount, id, charge);
  if (!sent.ok) {
    if (fromCard > 0) await putBackRefund(id).catch((err) => console.error("[refund] couldn't put the gift card back", err));
    return { ok: false, error: sent.error, plan };
  }
  const refund: OrderRefund = {
    id,
    at: now,
    amount,
    method: "card",
    reason,
    by: args.by,
    stripeId: sent.id,
    ...(plan.memberId ? { forOrder: plan.memberId, fromCard } : {}),
    ...(args.onCancel ? { onCancel: true } : {}),
  };
  const latest = (await getOrderById(charge.id)) || charge;
  const saved = await updateOrder(charge.id, { refunds: [...(latest.refunds || []), refund] }).catch(() => null);
  if (!saved) console.error("[refund] Stripe refunded but the order didn't save the refund", charge.id, refund);

  const shownOn = plan.memberId ? (await getOrderById(plan.memberId)) || charge : charge;
  const full = r2(cardRefunded(charge) + amount) >= r2(plan.charged);
  const giftNote = charge.giftCardOrder && fromCard > 0 ? `${money(fromCard)} of it came off your ${brand.shortName || brand.name} gift card${cardsTouched.length ? ` (${cardsTouched.join(", ")})` : ""}, so that amount is no longer on the card.` : undefined;
  const emailed = await emailCustomer(shownOn, amount, full, giftNote);
  const ref = shownOn.id.slice(-6).toUpperCase();
  return {
    ok: true,
    refund,
    plan: (await refundPlan(args.orderId)) || plan,
    emailed,
    note: `Refunded ${money(amount)} to the card for order ${ref}${fromCard > 0 ? ` (${money(fromCard)} off gift card ${cardsTouched.join(", ")})` : ""}${reason ? `: ${reason}` : ""}${saved ? "" : " (the order didn't save the refund; Stripe did refund it)"}${emailed ? "" : "; customer email not sent"}`,
  };
}
