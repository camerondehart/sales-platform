import { NextResponse } from "next/server";
import { Resend } from "resend";
import { getOrderById, updateOrder, isCompleted, type Order } from "@/lib/orders";
import { verifyStripeSignature, toCents } from "@/lib/cardPay";
import { syncOrderPoints } from "@/lib/loyalty";
import { deliverGiftCards, siteUrlFrom } from "@/lib/giftCardDelivery";
import { auditSystem } from "@/lib/audit";
import { buildInvoiceEmail, escapeHtml } from "@/lib/invoiceEmail";
import { createShopCardOrder } from "@/lib/shopCard";
import { customerReplyTo } from "@/lib/replyTo";
import { payOrderByCardGift } from "@/lib/cardGift";
import { giftMoney } from "@/lib/giftCardRules";

export const dynamic = "force-dynamic";

/**
 * Stripe webhook: a card / Apple Pay / Google Pay payment went through
 * (lib/cardPay.ts). Set up once in Stripe (Developers → Webhooks → Add endpoint):
 *   URL:    <your site>/api/webhooks/stripe
 *   Events: checkout.session.completed, checkout.session.async_payment_succeeded
 * then copy its "Signing secret" into Vercel as STRIPE_WEBHOOK_SECRET.
 *
 * Every request is checked against that secret; anything unsigned or stale is
 * refused. Safe to receive the same event twice: an order already marked paid
 * by this payment is left alone. The amount must match the order's total to
 * the cent, otherwise nothing changes and staff are told.
 */
export async function POST(req: Request) {
  const secret = (process.env.STRIPE_WEBHOOK_SECRET || "").trim();
  const raw = await req.text();
  if (!secret || !verifyStripeSignature(raw, req.headers.get("stripe-signature") || "", secret)) {
    return NextResponse.json({ error: "bad signature" }, { status: 400 });
  }
  let event: { type?: string; data?: { object?: any } };
  try {
    event = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  const type = event.type || "";
  if (type !== "checkout.session.completed" && type !== "checkout.session.async_payment_succeeded") {
    return NextResponse.json({ ok: true, ignored: type });
  }
  const s = event.data?.object || {};
  // A delayed payment method finishes later with async_payment_succeeded.
  if (s.payment_status !== "paid") return NextResponse.json({ ok: true, waiting: true });

  // Buy now / Pay by card from a shop product card or the cart: no order yet, make it now.
  if (s.metadata?.kind === "shop" && !s.metadata?.orderId) return shopPaid(s, siteUrlFrom(req));

  // Member order paid by card through a gift card (lib/cardGift.ts).
  if (s.metadata?.kind === "member_gift") return memberGiftPaid(s, siteUrlFrom(req));

  const orderId = String(s.metadata?.orderId || s.client_reference_id || "");
  const sessionId = String(s.id || "");
  const order = orderId ? await getOrderById(orderId) : null;
  if (!order || !sessionId) {
    console.error("[stripe] payment for an unknown order", orderId, sessionId);
    return NextResponse.json({ ok: true, unknownOrder: true });
  }
  if (order.paidByCard?.sessionId === sessionId) return NextResponse.json({ ok: true, duplicate: true });

  const amount = Number(s.amount_total) / 100;
  const ref = order.id.slice(-6).toUpperCase();
  const card = { at: Date.now(), sessionId, paymentIntent: typeof s.payment_intent === "string" ? s.payment_intent : undefined, amount };
  const site = siteUrlFrom(req);

  // Must be exactly this order's total, in dollars.
  if (String(s.currency || "").toLowerCase() !== "usd" || Number(s.amount_total) !== toCents(order.total)) {
    await auditSystem({ action: "order.paid_by_card", actor: "Stripe", targetType: "order", targetId: order.id, ok: false, after: { amount, sessionId }, note: `Card payment of $${amount.toFixed(2)} doesn't match order ${ref}'s total of $${order.total.toFixed(2)}: not marked paid` }).catch(() => {});
    await tellStaff(order, site, `⚠ Card payment doesn't match order ${ref}`, `<p>Stripe took <strong>$${amount.toFixed(2)}</strong> by card for order <strong>${ref}</strong>, but the order total is <strong>$${order.total.toFixed(2)}</strong>. The order was <strong>not</strong> marked paid. Check it in the Stripe dashboard and set the order by hand.</p>`);
    return NextResponse.json({ ok: true, mismatch: true });
  }

  // Already paid another way, or cancelled: record the card payment, change nothing else, tell staff.
  if (order.status !== "pending") {
    await updateOrder(order.id, { paidByCard: card });
    const cancelled = order.status === "cancelled";
    await auditSystem({ action: "order.paid_by_card", actor: "Stripe", targetType: "order", targetId: order.id, ok: true, after: { amount, sessionId }, note: `Paid $${amount.toFixed(2)} by card, but order ${ref} was already ${cancelled ? "cancelled" : "marked " + order.status}: status left as it was` }).catch(() => {});
    await tellStaff(order, site, `⚠ Card payment on order ${ref} (already ${order.status})`, `<p><strong>${escapeHtml(order.userName)}</strong> paid <strong>$${amount.toFixed(2)}</strong> by card for order <strong>${ref}</strong>, which was already <strong>${escapeHtml(order.status)}</strong>. ${cancelled ? "Refund it in the Stripe dashboard, or restore the order." : "If they also paid by Venmo or Zelle, refund one of the payments."}</p>`);
    return NextResponse.json({ ok: true, recorded: true });
  }

  const updated = await updateOrder(order.id, { status: "paid", paidAt: card.at, paidByCard: card });
  if (updated) await syncOrderPoints(updated).catch((err) => console.error("[stripe] points", err));
  // Card payment is a confirmed payment, so a gift card goes out now (and the order completes).
  let delivered = 0;
  if (updated?.giftCardOrder) delivered = (await deliverGiftCards(updated, site).catch((err) => { console.error("[stripe] gift cards", err); return []; })).length;
  await auditSystem({ action: "order.paid_by_card", actor: "Stripe", targetType: "order", targetId: order.id, ok: true, before: { status: "pending" }, after: { status: isCompleted(updated?.status || "paid") ? "completed" : "paid", amount, sessionId }, note: `Order ${ref} paid by card: $${amount.toFixed(2)}${delivered ? `, gift card${delivered > 1 ? "s" : ""} sent` : ""}` }).catch(() => {});
  await tellStaff(order, site, `💳 Order ${ref} paid by card by ${order.userName}`, `<p><strong>${escapeHtml(order.userName)}</strong> (${escapeHtml(order.userEmail)}) paid <strong>$${amount.toFixed(2)}</strong> by card for order <strong>${ref}</strong>. It's marked <strong>Paid</strong>; nothing to match. ${order.giftCardOrder ? "The gift card has been sent." : order.shippingMethod === "pickup" ? "Get it ready for pickup." : "Ship it."}</p>`);
  return NextResponse.json({ ok: true, paid: true });
}

/** A shop card payment (lib/shopCard.ts): create the order, email the customer and staff. */
async function shopPaid(s: any, site: string) {
  let made: Awaited<ReturnType<typeof createShopCardOrder>>;
  try {
    made = await createShopCardOrder(s);
  } catch (err) {
    console.error("[stripe] shop order failed", err);
    // Stripe tries again later.
    return NextResponse.json({ error: "couldn't save the order" }, { status: 500 });
  }
  if ("error" in made) return NextResponse.json({ error: made.error }, { status: made.error === "busy" ? 409 : 400 });
  const { order, duplicate, mismatch } = made;
  if (duplicate) return NextResponse.json({ ok: true, duplicate: true });
  const ref = order.id.slice(-6).toUpperCase();
  const amount = order.paidByCard?.amount ?? 0;
  if (mismatch) {
    await auditSystem({ action: "order.paid_by_card", actor: "Stripe", targetType: "order", targetId: order.id, ok: false, after: { amount, sessionId: s.id }, note: `Shop card payment of $${amount.toFixed(2)} doesn't match order ${ref}'s total of $${order.total.toFixed(2)}: order saved, not marked paid` }).catch(() => {});
    await tellStaff(order, site, `⚠ Card payment doesn't match order ${ref}`, `<p><strong>${escapeHtml(order.userName)}</strong> (${escapeHtml(order.userEmail)}) paid <strong>$${amount.toFixed(2)}</strong> by card from the shop, but the order (${ref}) now comes to <strong>$${order.total.toFixed(2)}</strong> (a price or product changed while they paid). The order is saved but <strong>not</strong> marked paid. Check it in the Stripe dashboard and set the order by hand.</p>`);
    return NextResponse.json({ ok: true, created: order.id, mismatch: true });
  }
  await auditSystem({ action: "order.paid_by_card", actor: "Stripe", targetType: "order", targetId: order.id, ok: true, after: { status: "paid", amount, sessionId: s.id }, note: `Shop order ${ref} paid by card: $${amount.toFixed(2)}` }).catch(() => {});
  const apiKey = process.env.RESEND_API_KEY;
  let emailed = false;
  if (apiKey && order.userEmail) {
    try {
      const sent = await new Resend(apiKey).emails.send({
        from: process.env.INQUIRY_FROM_EMAIL || "onboarding@resend.dev",
        to: order.userEmail,
        reply_to: customerReplyTo(),
        subject: `Your order is paid, thank you (Ref ${ref})`,
        html: buildInvoiceEmail(order, `${site}/pay/${order.paymentToken}`),
      });
      emailed = !sent.error;
    } catch (err) {
      console.error("[stripe] customer email", err);
    }
  }
  await tellStaff(order, site, `${emailed ? "" : "⚠ Customer confirmation NOT sent — "}💳 Shop order ${ref} paid by card by ${order.userName}`, `<p><strong>${escapeHtml(order.userName)}</strong> (${escapeHtml(order.userEmail)}) bought straight from the shop and paid <strong>$${amount.toFixed(2)}</strong> by card. Order <strong>${ref}</strong> is marked <strong>Paid</strong>; nothing to match. ${order.shippingMethod === "pickup" ? "<strong>Local pickup</strong>: get it ready." : "Ship it."}</p>`);
  return NextResponse.json({ ok: true, created: order.id, paid: true });
}

/** A member paid by card for a gift card that pays their order (lib/cardGift.ts). */
async function memberGiftPaid(s: any, site: string) {
  if (String(s.currency || "").toLowerCase() !== "usd" || !(Number(s.amount_total) > 0)) {
    console.error("[stripe] member gift card payment not in USD", s.id);
    return NextResponse.json({ ok: true, ignored: "currency" });
  }
  let done: Awaited<ReturnType<typeof payOrderByCardGift>>;
  try {
    done = await payOrderByCardGift(s);
  } catch (err) {
    console.error("[stripe] member gift card payment failed", err);
    // Stripe tries again later; the card is made once per session.
    return NextResponse.json({ error: "couldn't save" }, { status: 500 });
  }
  if (done.kind === "unknown") {
    console.error("[stripe] gift card payment for an unknown order", s.metadata?.orderId, s.id);
    return NextResponse.json({ ok: true, unknownOrder: true });
  }
  if (done.kind === "duplicate") return NextResponse.json({ ok: true, duplicate: true });
  const { order, card, amount } = done;
  const ref = order.id.slice(-6).toUpperCase();
  const who = `<strong>${escapeHtml(order.userName)}</strong> (${escapeHtml(order.userEmail)})`;
  if (done.kind === "kept") {
    await auditSystem({ action: "order.paid_by_card", actor: "Stripe", targetType: "order", targetId: order.id, ok: false, after: { amount, sessionId: s.id, giftCard: card.code }, note: `Paid ${giftMoney(amount)} by card for a gift card for order ${ref}, but ${done.why}: the whole ${giftMoney(amount)} stays on gift card ${card.code}` }).catch(() => {});
    await tellStaff(order, site, `⚠ Card payment on order ${ref} kept on a gift card`, `<p>${who} paid <strong>${giftMoney(amount)}</strong> by card to pay order <strong>${ref}</strong> through a gift card, but ${escapeHtml(done.why)}. Nothing was taken off the order: the whole ${giftMoney(amount)} is on their gift card <strong>${card.code}</strong> in their account. Leave it there for their next order, or refund it in the Stripe dashboard and void the card in Settings → Gift cards.</p>`);
    return NextResponse.json({ ok: true, kept: true });
  }
  const { applied, left } = done;
  await syncOrderPoints(order).catch((err) => console.error("[stripe] points", err));
  await auditSystem({ action: "order.paid_by_card", actor: "Stripe", targetType: "order", targetId: order.id, ok: true, before: { status: "pending" }, after: { status: "paid", amount, applied, left, sessionId: s.id, giftCard: card.code }, note: `Order ${ref} paid by card through a ${giftMoney(amount)} gift card (${card.code}): ${giftMoney(applied)} paid the order, ${giftMoney(left)} left on the card` }).catch(() => {});
  const apiKey = process.env.RESEND_API_KEY;
  if (apiKey && order.userEmail) {
    try {
      await new Resend(apiKey).emails.send({
        from: process.env.INQUIRY_FROM_EMAIL || "onboarding@resend.dev",
        to: order.userEmail,
        reply_to: customerReplyTo(),
        subject: `Your order is paid, thank you (Ref ${ref})`,
        html: buildInvoiceEmail(order, `${site}/pay/${order.paymentToken}`),
      });
    } catch (err) {
      console.error("[stripe] customer email", err);
    }
  }
  await tellStaff(order, site, `💳 Order ${ref} paid by card by ${order.userName}`, `<p>${who} paid <strong>${giftMoney(amount)}</strong> by card for a gift card (<strong>${card.code}</strong>). <strong>${giftMoney(applied)}</strong> of it paid order <strong>${ref}</strong>, which is marked <strong>Paid</strong>; nothing to match.${left > 0 ? ` The other ${giftMoney(left)} stays on the card in their account.` : ""} ${order.shippingMethod === "pickup" ? "Get it ready for pickup." : "Ship it."}</p>`);
  return NextResponse.json({ ok: true, paid: true, applied, left });
}

async function tellStaff(order: Order, site: string, subject: string, html: string) {
  const apiKey = process.env.RESEND_API_KEY;
  const to = process.env.INQUIRY_TO_EMAIL;
  if (!apiKey || !to) return;
  try {
    await new Resend(apiKey).emails.send({
      from: process.env.INQUIRY_FROM_EMAIL || "onboarding@resend.dev",
      to,
      subject,
      html: `${html}<p style="margin-top:1rem;"><a href="${site}/admin?order=${order.id}" style="display:inline-block;background:#85ba45;color:white;padding:0.7rem 1.4rem;border-radius:4px;text-decoration:none;font-weight:700;">Open this order in admin</a></p>`,
    });
  } catch (err) {
    console.error("[stripe] staff email", err);
  }
}
