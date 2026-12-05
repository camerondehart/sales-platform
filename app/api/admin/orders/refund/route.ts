import { NextResponse } from "next/server";
import { adminActor, isAdmin } from "@/lib/auth";
import { audited, auditDetail } from "@/lib/audit";
import { issueRefund, refundPlan } from "@/lib/refunds";

/**
 * Refunds (lib/refunds.ts).
 * GET ?orderId= : what can be refunded on the order, and the refunds so far.
 * POST {orderId, amount, reason?} : refund to the card through Stripe, or (Venmo,
 * Zelle, cash) note a refund staff made themselves. One Activity log entry each.
 */
export async function GET(req: Request) {
  if (!(await isAdmin())) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const id = new URL(req.url).searchParams.get("orderId") || "";
  const plan = id ? await refundPlan(id) : null;
  if (!plan) return NextResponse.json({ error: "Order not found." }, { status: 404 });
  return NextResponse.json({ ok: true, plan });
}

async function POST_handler(req: Request) {
  if (!(await isAdmin())) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as { orderId?: string; amount?: number | string; reason?: string };
  const orderId = String(body.orderId || "");
  if (!orderId) return NextResponse.json({ ok: false, error: "Which order?" }, { status: 400 });
  const r = await issueRefund({ orderId, amount: Number(body.amount), reason: body.reason, by: await adminActor() });
  auditDetail({
    targetId: orderId,
    before: r.plan ? { refunded: r.plan.refunded, max: r.plan.max } : undefined,
    after: r.ok ? { amount: r.refund.amount, method: r.refund.method, stripeId: r.refund.stripeId, reason: r.refund.reason, chargeOrder: r.plan.chargeId, emailed: r.emailed } : { amount: body.amount },
    ...(r.ok ? { action: r.refund.method === "offsite" ? "order.refund_offsite" : "order.refund", note: r.note } : {}),
  });
  if (!r.ok) return NextResponse.json({ ok: false, error: r.error, plan: r.plan || undefined }, { status: 400 });
  return NextResponse.json({ ok: true, refund: r.refund, plan: r.plan, emailed: r.emailed });
}

export const POST = audited("order.refund", "order", POST_handler);
