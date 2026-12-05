import { NextResponse } from "next/server";
import { adminActor, isAdmin } from "@/lib/auth";
import { getOrders, getOrderById, updateOrder, type OrderStatus } from "@/lib/orders";

import { syncOrderPoints } from "@/lib/loyalty";
import { giftCardsFollowStatus, siteUrlFrom } from "@/lib/giftCardDelivery";
import { normalizeStatus } from "@/lib/orderStatus";
import { audited, auditDetail, auditSystem } from "@/lib/audit";
import { issueRefund, refundPlan } from "@/lib/refunds";
import { returnStock, takeStock } from "@/lib/stock";
import { venmoLinks, offsiteSales } from "@/lib/venmoInbox";

const VALID_STATUSES: OrderStatus[] = [
  "inquiry", "pending", "paid", "completed", "cancelled",
  // Legacy values still accepted so older clients / stored data keep working
  "shipped", "picked-up",
];

export async function GET(req: Request) {
  if (!(await isAdmin())) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const userId = new URL(req.url).searchParams.get("userId");
  let orders = await getOrders();
  if (userId) orders = orders.filter((o) => o.userId === userId);
  orders.sort((a, b) => b.createdAt - a.createdAt);
  // Response only (never saved): which orders a verified Venmo email backs up.
  const links = await venmoLinks().catch(() => new Map());
  // Venmo payments marked "Handled off-site": revenue with no order (for the Overview's 7-day figure).
  const offsite = userId ? [] : (await offsiteSales().catch(() => [])).map((o) => ({ amount: o.total, at: o.paidAt || o.createdAt }));
  return NextResponse.json({ orders: links.size ? orders.map((o) => (links.has(o.id) ? { ...o, venmo: links.get(o.id) } : o)) : orders, offsite });
}

async function PATCH_handler(req: Request) {
  if (!(await isAdmin())) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const { id, status, money } = await req.json();
  if (!id || !status || !VALID_STATUSES.includes(status)) {
    return NextResponse.json({ error: "invalid_fields" }, { status: 400 });
  }

  // Normalize legacy values so everything stored from now on uses "completed".
  const nextStatus = status === "shipped" || status === "picked-up" ? "completed" : status;

  // Targeted read — don't download the whole store to look at one order.
  const existing = await getOrderById(id);
  auditDetail({ targetId: id, before: existing ? { status: existing.status, total: existing.total, customer: existing.userEmail } : undefined, after: { status: nextStatus } });

  const changes: Parameters<typeof updateOrder>[1] = { status: nextStatus };
  if (nextStatus === "paid") changes.paidAt = Date.now();
  if (nextStatus === "completed") {
    // Keep the detail timestamp that matches how the order was fulfilled —
    // the status no longer distinguishes them, but the order record still does.
    if (existing?.shippingMethod === "pickup") changes.pickedUpAt = Date.now();
    else changes.shippedAt = Date.now();
    // A completed order is settled, so make sure it's marked paid too.
    if (existing && !existing.paidAt) changes.paidAt = Date.now();
    // Loyalty points wait an hour from here (lib/loyalty.ts).
    if (!existing || normalizeStatus(existing.status) !== "completed" || !existing.completedAt) changes.completedAt = Date.now();
  } else {
    changes.completedAt = undefined;
  }

  // Stock counts: a cancel puts the order's units back; un-cancelling takes them again.
  let stockMoved: "returned" | "retaken" | null = null;
  if (existing?.stockTaken?.length) {
    if (nextStatus === "cancelled" && existing.status !== "cancelled" && !existing.stockReturnedAt) {
      try {
        await returnStock(existing.stockTaken);
        changes.stockReturnedAt = Date.now();
        stockMoved = "returned";
      } catch (err) {
        console.error("[orders] couldn't put stock back", err);
      }
    } else if (nextStatus !== "cancelled" && existing.stockReturnedAt) {
      try {
        await takeStock(existing.stockTaken.map((t) => ({ productId: t.productId, quantity: t.qty })), new Map());
        changes.stockReturnedAt = undefined;
        stockMoved = "retaken";
      } catch (err) {
        console.error("[orders] couldn't take stock again", err);
      }
    }
  }
  if (stockMoved) auditDetail({ after: { status: nextStatus, stock: stockMoved, units: existing!.stockTaken } });

  const order = await updateOrder(id, changes);
  if (!order) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  // Loyalty points follow the order (lib/loyalty.ts): completed = its product
  // dollars in points, anything else = none; cancelling also returns points
  // spent on it, and setting it back from cancelled spends them again.
  try {
    const moved = await syncOrderPoints(order);
    if (moved.earned || moved.takenBack || moved.returned || moved.respent) {
      auditDetail({ after: { status: nextStatus, ...(stockMoved ? { stock: stockMoved, units: existing!.stockTaken } : {}), points: moved } });
    }
  } catch (err) {
    console.error("[orders] couldn't update loyalty points", err);
  }

  // Gift cards (lib/giftCardDelivery.ts): staff setting Paid/Completed confirms the
  // payment and delivers a gift card order; cancelling voids unspent cards and puts
  // back gift card balance the order used.
  let gift: Awaited<ReturnType<typeof giftCardsFollowStatus>> = {};
  try {
    gift = await giftCardsFollowStatus(existing, order, siteUrlFrom(req), true);
    if (gift.delivered || gift.voided || gift.returned || gift.retaken) auditDetail({ after: { status: nextStatus, giftCards: gift } });
  } catch (err) {
    console.error("[orders] gift cards", err);
    gift = { spentWarning: "The gift cards on this order couldn't be updated. Try again in a minute." };
  }
  // Cancel choice: a member order paid by card through a gift
  // card. "credit" (default, as before) = its part is back on their gift card;
  // "refund" = what's still unspent on that card goes back to their card through
  // Stripe and the card is voided, never both.
  let refundNote: string | undefined;
  let refunded: number | undefined;
  if (nextStatus === "cancelled" && existing?.status !== "cancelled" && money === "refund" && existing?.paidByCard?.giftCard && !existing.giftCardOrder && !gift.spentWarning) {
    const plan = await refundPlan(id).catch(() => null);
    const left = plan ? Math.round((plan.charged - plan.refunded) * 100) / 100 : 0;
    if (!plan || plan.kind !== "card" || !(plan.max > 0)) {
      refundNote = `The order is cancelled, but nothing could be refunded: ${plan?.why || "the card payment wasn't found"}. What's left stays on their gift card.`;
    } else {
      const r = await issueRefund({ orderId: id, amount: plan.max, reason: "Order cancelled", by: await adminActor(), onCancel: true });
      if (r.ok) {
        refunded = r.refund.amount;
        const kept = Math.round((left - r.refund.amount) * 100) / 100;
        refundNote = `Cancelled and refunded $${r.refund.amount.toFixed(2)} to their card. The gift card is now empty and voided.${kept > 0 ? ` $${kept.toFixed(2)} of the card was already spent on other orders, so that part wasn't refunded.` : ""}${r.emailed ? " They've been emailed." : " The refund email didn't send."}`;
        await auditSystem({ action: "order.refund", actor: await adminActor(), actorType: "admin", source: "human", targetType: "order", targetId: id, ok: true, after: { amount: r.refund.amount, method: "card", stripeId: r.refund.stripeId, chargeOrder: r.plan.chargeId, onCancel: true, emailed: r.emailed }, note: r.note }).catch(() => {});
      } else {
        refundNote = `The order is cancelled, but the refund didn't go through: ${r.error} The money is back on their gift card instead; you can refund it from the order later.`;
        await auditSystem({ action: "order.refund", actor: await adminActor(), actorType: "admin", source: "human", targetType: "order", targetId: id, ok: false, after: { amount: plan.max, onCancel: true }, note: r.error }).catch(() => {});
      }
    }
    auditDetail({ after: { status: nextStatus, money: "refund", ...(refunded ? { refunded } : {}) } });
  } else if (nextStatus === "cancelled" && existing?.paidByCard?.giftCard && !existing.giftCardOrder) {
    auditDetail({ after: { status: nextStatus, money: "credit", ...(gift.returned ? { giftCards: gift } : {}) } });
  }

  const shown = order.giftCardOrder && gift.delivered && order.status === "paid" ? { ...order, status: "completed" as const } : order;
  return NextResponse.json({ ok: true, order: shown, ...(refundNote ? { refundNote } : {}), ...(refunded ? { refunded } : {}), ...(gift.spentWarning ? { warning: gift.spentWarning } : {}), ...(gift.delivered ? { giftCardsDelivered: gift.delivered } : {}) });
}

// One audit-log entry per request (see lib/audit.ts).
export const PATCH = audited("order.status_change", "order", PATCH_handler);
