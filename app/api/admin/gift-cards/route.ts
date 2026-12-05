import { NextResponse } from "next/server";
import { isAdmin } from "@/lib/auth";
import { audited, auditDetail } from "@/lib/audit";
import { isEnabled } from "@/lib/flags";
import { adjustBalance, allGiftCards, isScheduled, memberGiftCards, rescheduleCard, staffAddCredit, voidCard } from "@/lib/giftCards";
import { getUsers } from "@/lib/users";
import { giftMoney, giftSendLabel, validSendAt } from "@/lib/giftCardRules";
import { sendScheduledGiftCards, siteUrlFrom } from "@/lib/giftCardDelivery";

export const dynamic = "force-dynamic";

// Settings → Gift cards: every card with its state and balance (staff only).
// ?member=<user id>: that member's cards and account credit, for their History.
export async function GET(req: Request) {
  if (!(await isAdmin())) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const memberId = new URL(req.url).searchParams.get("member");
  if (memberId) {
    const user = (await getUsers()).find((u) => u.id === memberId);
    if (!user) return NextResponse.json({ error: "No such member." }, { status: 404 });
    const { cards, credit } = await memberGiftCards(user);
    const strip = ({ token: _t, ...c }: (typeof cards)[number]) => ({ ...c, ref: c.orderId.slice(-6).toUpperCase() });
    return NextResponse.json({ switchOn: await isEnabled("gift_cards").catch(() => false), cards: cards.map(strip), credit: credit ? strip(credit) : null }, { headers: { "Cache-Control": "no-store" } });
  }
  const cards = (await allGiftCards()).slice().sort((a, b) => b.createdAt - a.createdAt);
  return NextResponse.json(
    {
      switchOn: await isEnabled("gift_cards").catch(() => false),
      cards: cards.map(({ token: _t, ...c }) => ({ ...c, ref: c.orderId.slice(-6).toUpperCase() })),
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}

async function POST_handler(req: Request) {
  if (!(await isAdmin())) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  // Edit balance: set an active card to a new amount (never below $0), with an optional reason.
  // `by` (member History Add / Take off): change it by that much instead.
  if (body.action === "balance" && body.id) {
    const reason = String(body.reason || "").trim().slice(0, 200);
    const by = body.by !== undefined && body.by !== null && body.by !== "" ? Number(body.by) : undefined;
    const r = await adjustBalance(String(body.id), Number(body.balance), reason, by);
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: 409 });
    const c = r.card;
    auditDetail({
      action: "giftcard.balance",
      targetId: c.id,
      before: { balance: r.before },
      after: { balance: c.balance, code: c.code, to: c.toEmail, reason: reason || undefined },
      note: `${c.kind === "credit" ? `Account credit for ${c.toEmail}` : `Gift card ${c.code}`} balance ${giftMoney(r.before)} → ${giftMoney(c.balance)}${reason ? ` (${reason})` : ""}`,
    });
    return NextResponse.json({ ok: true, balance: c.balance });
  }
  // Member History: give account credit to a member who has no credit record yet (or add to it).
  if (body.action === "credit" && body.memberId) {
    const user = (await getUsers()).find((u) => u.id === String(body.memberId));
    if (!user) return NextResponse.json({ error: "No such member." }, { status: 404 });
    const reason = String(body.reason || "").trim().slice(0, 200);
    const r = await staffAddCredit(user, Number(body.amount), reason);
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: 409 });
    const c = r.card;
    auditDetail({
      action: "giftcard.balance",
      targetId: c.id,
      before: { balance: r.before },
      after: { balance: c.balance, credit: true, to: c.toEmail, reason: reason || undefined },
      note: `Account credit for ${user.email} ${giftMoney(r.before)} → ${giftMoney(c.balance)}${reason ? ` (${reason})` : ""}`,
    });
    return NextResponse.json({ ok: true, balance: c.balance });
  }
  // Scheduled send: staff send a paid scheduled card now, or change its date.
  if (body.action === "send_now" && body.id) {
    const before = (await allGiftCards()).find((c) => c.id === String(body.id));
    if (!before || !isScheduled(before)) return NextResponse.json({ error: before?.state === "awaiting" ? "This card isn't paid yet. It's sent once the payment is confirmed." : "This card isn't waiting to be sent." }, { status: 409 });
    const [card] = await sendScheduledGiftCards(siteUrlFrom(req), [before.id]);
    if (!card) return NextResponse.json({ error: "This card isn't waiting to be sent." }, { status: 409 });
    auditDetail({ action: "giftcard.send_now", targetId: card.id, before: { sendAt: before.sendAt }, after: { state: "active", code: card.code, to: card.toEmail }, note: `Gift card ${card.code} sent now (was scheduled for ${giftSendLabel(before.sendAt || 0)})` });
    return NextResponse.json({ ok: true });
  }
  if (body.action === "schedule" && body.id) {
    const v = validSendAt(body.sendAt);
    if (!v.ok) return NextResponse.json({ error: v.error }, { status: 400 });
    const r = await rescheduleCard(String(body.id), v.at);
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: 409 });
    auditDetail({ action: "giftcard.schedule", targetId: r.card.id, before: { sendAt: r.before }, after: { sendAt: v.at, code: r.card.code, to: r.card.toEmail }, note: `Gift card ${r.card.code} send date ${r.before ? giftSendLabel(r.before) : "as soon as paid"} → ${giftSendLabel(v.at)}` });
    return NextResponse.json({ ok: true, sendAt: v.at });
  }
  if (body.action !== "void" || !body.id) return NextResponse.json({ error: "Unknown action." }, { status: 400 });
  const before = (await allGiftCards()).find((c) => c.id === body.id);
  const card = await voidCard(String(body.id));
  if (!card) return NextResponse.json({ error: "That card isn't active." }, { status: 409 });
  auditDetail({ targetId: card.id, before: before ? { state: before.state, balance: before.balance } : undefined, after: { state: "void", code: card.code, to: card.toEmail }, note: `Gift card ${card.code} voided` });
  return NextResponse.json({ ok: true });
}

export const POST = audited("giftcard.void", "giftcard", POST_handler);
