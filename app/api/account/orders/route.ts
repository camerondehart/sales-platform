import { NextResponse } from "next/server";
import { Resend } from "resend";
import { getApprovedVisitor, getVisitor } from "@/lib/auth";
import { getOrdersByUser, getOrderById, updateOrder, type Order } from "@/lib/orders";
import { isEnabled } from "@/lib/flags";
import { tooMany } from "@/lib/publicLimits";
import { returnStock } from "@/lib/stock";
import { syncOrderPoints } from "@/lib/loyalty";
import { giftCardsFollowStatus, siteUrlFrom } from "@/lib/giftCardDelivery";
import { auditSystem } from "@/lib/audit";
import { escapeHtml } from "@/lib/invoiceEmail";
import { cardGiftPairs, cardGiftPart } from "@/lib/cardGiftView";

/**
 * A member may cancel their own order while it's unpaid (switch member_cancel,
 * ): still Pending (waiting for Venmo, Zelle, cash or card) and
 * never paid by card. Paid, completed, cancelled and price-request orders can't.
 */
function memberCanCancel(o: Order): boolean {
  return o.status === "pending" && !o.isInquiry && !o.paidAt && !o.paidByCard;
}

// A member's own order history (safe fields only).
export async function GET() {
  const user = await getApprovedVisitor();
  if (!user) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const [orders, cancelOn] = await Promise.all([getOrdersByUser(user.id), isEnabled("member_cancel").catch(() => false)]);
  // A gift card bought by card to pay one of their orders shows inside that order (lib/cardGiftView.ts).
  const { hidden } = cardGiftPairs(orders);
  return NextResponse.json({
    orders: orders.filter((o) => !hidden.has(o.id)).map((o) => ({
      id: o.id,
      shortId: o.id.slice(-6).toUpperCase(),
      items: o.items,
      shippingMethod: o.shippingMethod,
      shippingCost: o.shippingCost,
      subtotal: o.subtotal,
      discount: o.discount || 0,
      total: o.total,
      status: o.status,
      isInquiry: o.isInquiry,
      createdAt: o.createdAt,
      trackingNumber: o.trackingNumber || null,
      // Cash-at-pickup orders confirm collection rather than payment.
      paymentMethod: o.paymentMethod || "invoice",
      giftCardOrder: !!o.giftCardOrder,
      giftCardApplied: o.giftCardApplied || 0,
      accountCreditApplied: o.accountCreditApplied || 0,
      ...(cardGiftPart(o) > 0
        ? { cardGift: { charged: o.paidByCard!.amount, applied: cardGiftPart(o), left: Math.max(0, Math.round(((o.paidByCard!.amount || 0) - cardGiftPart(o)) * 100) / 100), code: o.paidByCard!.giftCard } }
        : {}),
      // Token lets them reach their own pay page for pending orders
      paymentToken: o.status === "pending" ? o.paymentToken : null,
      ...(cancelOn && memberCanCancel(o) ? { canCancel: true } : {}),
    })),
  });
}

// Cancel order (member, unpaid only). Same effects as staff setting Cancelled
// in app/api/admin/orders: stock back, gift card / credit back, points back.
export async function POST(req: Request) {
  const user = await getApprovedVisitor();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (!(await isEnabled("member_cancel").catch(() => false))) {
    return NextResponse.json({ error: "Cancelling orders isn't available right now. Please contact us." }, { status: 403 });
  }
  const slow = tooMany(req, "order-cancel", { max: 20, minutes: 10 }, { key: user.id, max: 10, minutes: 10 });
  if (slow) return slow;
  let body: { action?: string; id?: string } = {};
  try {
    body = await req.json();
  } catch {}
  if (body.action !== "cancel" || typeof body.id !== "string" || !body.id) {
    return NextResponse.json({ error: "Which order?" }, { status: 400 });
  }
  const existing = await getOrderById(body.id.slice(0, 80));
  // Someone else's order looks the same as no order.
  if (!existing || existing.userId !== user.id) return NextResponse.json({ error: "not_found" }, { status: 404 });
  if (existing.status === "cancelled") return NextResponse.json({ ok: true, status: "cancelled", already: true });
  if (!memberCanCancel(existing)) {
    return NextResponse.json({ error: "This order has already been paid, so it can't be cancelled here. Please contact us and we'll help." }, { status: 400 });
  }

  const changes: Parameters<typeof updateOrder>[1] = { status: "cancelled", completedAt: undefined, cancelledByMember: Date.now() };
  let stockMoved = false;
  if (existing.stockTaken?.length && !existing.stockReturnedAt) {
    try {
      await returnStock(existing.stockTaken);
      changes.stockReturnedAt = Date.now();
      stockMoved = true;
    } catch (err) {
      console.error("[account/orders] couldn't put stock back", err);
    }
  }
  const order = await updateOrder(existing.id, changes);
  if (!order) return NextResponse.json({ error: "not_found" }, { status: 404 });

  let points: Awaited<ReturnType<typeof syncOrderPoints>> | undefined;
  try {
    points = await syncOrderPoints(order);
  } catch (err) {
    console.error("[account/orders] points", err);
  }
  let gift: Awaited<ReturnType<typeof giftCardsFollowStatus>> = {};
  try {
    gift = await giftCardsFollowStatus(existing, order, siteUrlFrom(req), false);
  } catch (err) {
    console.error("[account/orders] gift cards", err);
    gift = { spentWarning: "The gift cards on this order couldn't be updated. Check them in Settings → Gift cards." };
  }

  const ref = order.id.slice(-6).toUpperCase();
  const actingAs = (await getVisitor().catch(() => null))?.as;
  await auditSystem({
    action: "order.member_cancel",
    actor: actingAs ? `${actingAs} (as ${user.email})` : user.email,
    actorType: "member",
    source: "human",
    targetType: "order",
    targetId: order.id,
    before: { status: existing.status, total: existing.total },
    after: {
      status: "cancelled",
      ...(stockMoved ? { stock: "returned", units: existing.stockTaken } : {}),
      ...(points && (points.returned || points.takenBack) ? { points } : {}),
      ...(gift.returned || gift.voided ? { giftCards: gift } : {}),
    },
    ok: true,
    note: `${user.name || user.email} cancelled unpaid order ${ref} ($${order.total.toFixed(2)})${gift.spentWarning ? `. ${gift.spentWarning}` : ""}`,
  }).catch(() => {});

  // Tell the staff inbox, like the customer's "I've paid" does (best effort).
  const apiKey = process.env.RESEND_API_KEY;
  const adminEmail = process.env.INQUIRY_TO_EMAIL;
  if (apiKey && adminEmail) {
    try {
      const adminLink = `${siteUrlFrom(req)}/admin?order=${order.id}`;
      const extras = [
        stockMoved ? "Its items were put back in Stock counts." : "",
        gift.returned ? "The gift card / account credit it used was put back." : "",
        gift.voided ? "Its unsent gift card was voided." : "",
        points?.returned ? "Points spent on it were given back." : "",
        gift.spentWarning ? escapeHtml(gift.spentWarning) : "",
      ].filter(Boolean).join(" ");
      await new Resend(apiKey).emails.send({
        from: process.env.INQUIRY_FROM_EMAIL || "onboarding@resend.dev",
        to: adminEmail,
        subject: `✕ Order ${ref} cancelled by ${order.userName}`,
        html: `<p><strong>${escapeHtml(order.userName)}</strong> (${escapeHtml(order.userEmail)}) cancelled their unpaid order <strong>${ref}</strong> ($${order.total.toFixed(2)}) from their account. No need to pack or ship it.${extras ? ` ${extras}` : ""}</p><p>If a payment for it still arrives, refund it or set the order back to Pending.</p><p style="margin-top:1rem;"><a href="${adminLink}" style="display:inline-block;background:#85ba45;color:white;padding:0.7rem 1.4rem;border-radius:4px;text-decoration:none;font-weight:700;">Open this order in admin</a></p>`,
      });
    } catch (err) {
      console.error("[account/orders] staff email", err);
    }
  }

  return NextResponse.json({ ok: true, status: "cancelled" });
}
