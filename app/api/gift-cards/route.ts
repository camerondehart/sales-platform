import { NextResponse } from "next/server";
import { cardOffered } from "@/lib/cardPay";
import { Resend } from "resend";
import { tooMany } from "@/lib/publicLimits";
import { getApprovedVisitor, getVisitor } from "@/lib/auth";
import { isEnabled } from "@/lib/flags";
import { getSettings } from "@/lib/settings";
import { addOrder, updateOrder } from "@/lib/orders";
import { customerReplyTo } from "@/lib/replyTo";
import { buildInvoiceEmail, escapeHtml } from "@/lib/invoiceEmail";
import { addAwaitingCard, claimByCode, giftCardsSentBy, giftWallet, redeemToCredit, toWalletCard } from "@/lib/giftCards";
import { auditSystem } from "@/lib/audit";
import { siteUrlFrom } from "@/lib/giftCardDelivery";
import { recordRisk } from "@/lib/riskLog";
import { cleanDesign, cleanWords, DESIGN_LINE_MAX, DESIGN_PROMPT_MAX } from "@/lib/giftDesign";
import { designGiftCard } from "@/lib/giftDesigner";
import { checkCardText, DECLINE_MESSAGE } from "@/lib/giftContent";
import { brand } from "@/lib/brand";
import {
  DEFAULT_GIFT_BONUS,
  GIFT_NOTE_MAX,
  GIFT_OCCASIONS,
  giftBonusFor,
  giftMoney,
  occasionOf,
  validGiftAmount,
  GIFT_MIN,
  GIFT_MAX,
  giftSendLabel,
  validSendAt,
  type GiftBonusRule,
} from "@/lib/giftCardRules";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

async function bonusRule(): Promise<GiftBonusRule> {
  const s = await getSettings();
  return {
    enabled: s.giftBonusEnabled ?? DEFAULT_GIFT_BONUS.enabled,
    per: s.giftBonusPer ?? DEFAULT_GIFT_BONUS.per,
    step: s.giftBonusStep ?? DEFAULT_GIFT_BONUS.step,
    max: s.giftBonusMax ?? DEFAULT_GIFT_BONUS.max,
  };
}

// A member's gift cards: what they hold, what they've sent, and the bonus rule.
export async function GET() {
  const user = await getApprovedVisitor();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const enabled = await isEnabled("gift_cards").catch(() => false);
  if (!enabled) return NextResponse.json({ enabled: false, cards: [], sent: [], balance: 0 });
  const [wallet, sent, creditOn] = await Promise.all([giftWallet(user), giftCardsSentBy(user.id), isEnabled("account_credit").catch(() => false)]);
  return NextResponse.json(
    {
      enabled: true,
      balance: wallet.balance,
      // Account credit (switch account_credit): shown whenever there is some, Redeem only with the switch on.
      credit: wallet.credit,
      canRedeem: creditOn,
      cards: wallet.cards.map(toWalletCard),
      sent: sent.map((c) => ({ id: c.id, amount: c.amount, occasion: c.occasion, toName: c.toName, state: c.state, createdAt: c.createdAt, deliveredAt: c.deliveredAt, ...(c.sendAt && c.state === "awaiting" ? { sendAt: c.sendAt, paid: !!c.paidAt } : {}) })),
      bonus: await bonusRule(),
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function POST(req: Request) {
  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  // Designs and redeeming have their own limits (below), so they never block buying.
  if (body?.action !== "design" && body?.action !== "redeem") {
    const limited = tooMany(req, "gift-cards", { max: 20, minutes: 10 });
    if (limited) return limited;
  }
  const member = await getApprovedVisitor();
  // Public visitors may buy a card; everything else needs a member.
  if (!member && body?.action !== "buy") return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (!(await isEnabled("gift_cards").catch(() => false))) return NextResponse.json({ error: "Gift cards aren't available right now." }, { status: 403 });
  let user = member;
  if (!user) {
    // Same limit as the public checkout form.
    const slow = tooMany(req, "gift-cards-public", { max: 8, minutes: 10 });
    if (slow) return slow;
    const name = String(body.fromName || "").trim().slice(0, 60);
    const email = String(body.buyerEmail || "").trim().toLowerCase().slice(0, 200);
    if (!name) return NextResponse.json({ error: "Add your name so they know who it's from." }, { status: 400 });
    if (!EMAIL_RE.test(email)) return NextResponse.json({ error: "Add your email so we can send you how to pay." }, { status: 400 });
    // Like a public-shop order: not tied to a member account (no bonus credit, no designs).
    user = { id: `guest_${email}`, name, email } as NonNullable<typeof member>;
  }
  const guest = !member;

  if (body.action === "claim") {
    const r = await claimByCode(user, String(body.code || ""));
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: 400 });
    return NextResponse.json({ ok: true, card: toWalletCard(r.card) });
  }

  // "Redeem to my account" (switch account_credit): move a
  // card's balance into the member's account credit. By card id from the
  // wallet, or by the card page's token.
  if (body.action === "redeem") {
    if (!(await isEnabled("account_credit").catch(() => false))) return NextResponse.json({ error: "Redeeming to your account isn't available right now." }, { status: 403 });
    // Its own limit (per member and per address), so redeeming never eats into buying.
    const slow = tooMany(req, "gift-redeem", { max: 30, minutes: 10 }, { key: user.id, max: 10, minutes: 10 });
    if (slow) return slow;
    const id = typeof body.id === "string" ? body.id.slice(0, 80) : undefined;
    const token = typeof body.token === "string" ? body.token.slice(0, 100) : undefined;
    if (!id && !token) return NextResponse.json({ error: "Which card?" }, { status: 400 });
    const r = await redeemToCredit(user, { id, token });
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: 400 });
    await auditSystem({
      action: "giftcard.redeem",
      actor: user.email,
      actorType: "member",
      source: "human",
      targetType: "giftcard",
      targetId: r.card.id,
      after: { code: r.card.code, amount: r.amount, credit: r.credit },
      ok: true,
      note: `${user.name || user.email} redeemed ${r.card.code} (${giftMoney(r.amount)}) to account credit, now ${giftMoney(r.credit)}`,
    }).catch(() => {});
    return NextResponse.json({ ok: true, amount: r.amount, credit: r.credit });
  }

  // "Other" theme: design a card from the buyer's words.
  // Each try is a model run, so it has its own, tighter limit per member.
  if (body.action === "design") {
    if (!(await isEnabled("gift_card_designer").catch(() => false))) return NextResponse.json({ error: "Custom designs aren't available right now." }, { status: 403 });
    const prompt = cleanWords(body.prompt, DESIGN_PROMPT_MAX);
    if (prompt.length < 3) return NextResponse.json({ error: "Tell us a little about the card you'd like first." }, { status: 400 });
    const slow = tooMany(req, "gift-design", { max: 30, minutes: 30 }, { key: user.id, max: 8, minutes: 30 });
    if (slow) return NextResponse.json({ error: "That's a lot of designs in a short while. Pick your favorite, or try again in a little bit." }, { status: 429, headers: { "Retry-After": "600" } });
    const r = await designGiftCard({ prompt, line: cleanWords(body.line, DESIGN_LINE_MAX), req });
    if (r.declined) return NextResponse.json({ declined: true, error: DECLINE_MESSAGE }, { status: 422, headers: { "Cache-Control": "no-store" } });
    return NextResponse.json({ ok: true, design: r.design }, { headers: { "Cache-Control": "no-store" } });
  }

  if (body.action !== "buy") return NextResponse.json({ error: "Unknown action." }, { status: 400 });

  const amount = validGiftAmount(body.amount);
  if (amount === null) return NextResponse.json({ error: `Choose an amount from ${giftMoney(GIFT_MIN)} to ${giftMoney(GIFT_MAX)}, in whole dollars.` }, { status: 400 });
  const occasion = occasionOf(body.occasion);
  const toName = String(body.toName || "").trim().slice(0, 60);
  const toEmail = String(body.toEmail || "").trim().toLowerCase().slice(0, 200);
  const fromName = (String(body.fromName || "").trim() || user.name).slice(0, 60);
  const note = String(body.note || "").trim().slice(0, GIFT_NOTE_MAX) || undefined;
  if (!toName) return NextResponse.json({ error: "Who is the card for? Add their name." }, { status: 400 });
  if (!EMAIL_RE.test(toEmail)) return NextResponse.json({ error: "Add the recipient's email so we can send them the card." }, { status: 400 });
  // Scheduled send: "YYYY-MM-DDTHH:mm" in brand.timezone; blank = send as soon as it's paid.
  let sendAt: number | undefined;
  if (body.sendAt) {
    const v = validSendAt(body.sendAt);
    if (!v.ok) return NextResponse.json({ error: v.error }, { status: 400 });
    sendAt = v.at;
  }
  // A custom card keeps the design shown in the preview, cleaned again here
  // (the browser could send anything). No design, or the switch off = refused.
  let design: ReturnType<typeof cleanDesign> = null;
  if (occasion === "custom") {
    if (guest) return NextResponse.json({ error: "Pick one of the cards shown." }, { status: 400 });
    if (!(await isEnabled("gift_card_designer").catch(() => false))) return NextResponse.json({ error: "Custom designs aren't available right now. Pick one of the other cards." }, { status: 403 });
    design = cleanDesign(body.design, { line: body.design?.line });
    if (!design) return NextResponse.json({ error: "Design your card first (press Design my card)." }, { status: 400 });
    // The words can be edited after designing, so the content check runs again here.
    if (!checkCardText(design.line, design.title, design.prompt).ok) return NextResponse.json({ declined: true, error: DECLINE_MESSAGE }, { status: 422 });
  }

  // Bonus credit lands in the buyer's member account, so public buyers get none.
  const bonus = guest ? 0 : giftBonusFor(amount, await bonusRule());
  const label = occasion === "custom" ? "Custom" : GIFT_OCCASIONS.find((o) => o.key === occasion)?.label || "Gift";
  const visitor = guest ? null : await getVisitor().catch(() => null);

  // A normal order carries the payment: pay link, invoice, reminders, Venmo/Zelle matching.
  const order = await addOrder({
    userId: user.id,
    userName: user.name,
    userEmail: user.email,
    items: [{ productId: "gift-card", productName: `${label} gift card for ${toName}`, price: giftMoney(amount), quantity: 1 }],
    shippingMethod: "pickup",
    shippingCost: 0,
    subtotal: amount,
    total: amount,
    isInquiry: false,
    status: "pending",
    paymentMethod: "invoice",
    source: guest ? "retail" : "member",
    giftCardOrder: true,
    ...(visitor?.as ? { placedBy: visitor.as } : {}),
  });

  try {
    await addAwaitingCard({ amount, occasion, toName, toEmail, fromName, fromEmail: user.email, fromUserId: guest ? "" : user.id, buyerName: user.name, note, ...(design ? { design } : {}), orderId: order.id, bonus: bonus > 0 ? bonus : undefined, ...(sendAt ? { sendAt } : {}) });
  } catch (err) {
    console.error("[gift cards] couldn't save the card", err);
    await updateOrder(order.id, { status: "cancelled" }).catch(() => {});
    return NextResponse.json({ error: "We couldn't save your gift card. Nothing was charged. Please try again in a minute." }, { status: 503 });
  }
  if (!order.placedBy) await recordRisk(req, "order", order.id, order.userEmail);

  const site = siteUrlFrom(req);
  const payLink = `${site}/pay/${order.paymentToken}`;
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.INQUIRY_FROM_EMAIL || "onboarding@resend.dev";
  const ref = order.id.slice(-6).toUpperCase();
  let emailed = false;
  if (apiKey) {
    const resend = new Resend(apiKey);
    try {
      const sent = await resend.emails.send({ from, to: user.email, reply_to: customerReplyTo(), subject: `Your ${giftMoney(amount)} gift card for ${toName}: how to pay (Ref ${ref})`, html: buildInvoiceEmail(order, payLink, null, await cardOffered(order)) });
      emailed = !sent.error;
      if (sent.error) console.error("[gift cards] invoice refused", sent.error);
    } catch (err) {
      console.error("[gift cards] invoice failed", err);
    }
    const adminEmail = process.env.INQUIRY_TO_EMAIL;
    if (adminEmail) {
      try {
        await resend.emails.send({
          from,
          to: adminEmail,
          reply_to: user.email,
          subject: `${emailed ? "" : "⚠ Customer email NOT sent — "}New gift card from ${user.name}${guest ? " (public shop)" : ""} — ${giftMoney(amount)}`,
          html: `<p><strong>${escapeHtml(user.name)}</strong> (${escapeHtml(user.email)}) ordered a <strong>${giftMoney(amount)} ${escapeHtml(label)} gift card</strong> for ${escapeHtml(toName)} (${escapeHtml(toEmail)}). Ref <strong>${ref}</strong>.</p>${sendAt ? `<p>Scheduled to send on <strong>${escapeHtml(giftSendLabel(sendAt))}</strong> (${brand.timezoneLabel}). It goes out then, as long as the payment is confirmed by that time (or as soon as it is after).</p>` : ""}<p>The card is sent automatically once the payment is confirmed: match the Venmo/Zelle payment, or mark the order Paid or Completed.${bonus > 0 ? ` The buyer then gets ${giftMoney(bonus)} bonus credit.` : ""}</p><p><a href="${site}/admin?order=${order.id}">Open this order in admin</a></p>`,
        });
      } catch (err) {
        console.error("[gift cards] admin email failed", err);
      }
    }
  }
  return NextResponse.json({ ok: true, orderId: order.id, ref, total: amount, bonus, emailed, payLink: `/pay/${order.paymentToken}`, ...(sendAt ? { sendAt } : {}) });
}
