import { NextResponse } from "next/server";
import { tooMany } from "@/lib/publicLimits";
import { getOrderByToken } from "@/lib/orders";
import { cardOffered, startCardCheckout } from "@/lib/cardPay";
import { siteUrlFrom } from "@/lib/giftCardDelivery";

export const dynamic = "force-dynamic";

/**
 * Pay by card / Apple Pay / Google Pay (lib/cardPay.ts). Takes the order's
 * payment token (the same one as the /pay link, so it works signed in or not)
 * and returns Stripe's hosted payment page to send the customer to.
 */
export async function POST(req: Request) {
  const limited = tooMany(req, "pay-card", { max: 12, minutes: 10 });
  if (limited) return limited;
  let token = "";
  try {
    token = String((await req.json()).token || "");
  } catch {}
  const order = await getOrderByToken(token);
  if (!order) return NextResponse.json({ error: "not_found" }, { status: 404 });
  if (order.status === "paid" || order.paidByCard) return NextResponse.json({ error: "This order is already paid." }, { status: 409 });
  if (!(await cardOffered(order))) {
    return NextResponse.json({ error: "Card payment isn't available for this order. Please pay with Venmo or Zelle." }, { status: 400 });
  }
  const started = await startCardCheckout(order, siteUrlFrom(req));
  if (!started.ok) return NextResponse.json({ error: started.error }, { status: 502 });
  return NextResponse.json({ ok: true, url: started.url });
}
