import { NextResponse } from "next/server";
import { tooMany } from "@/lib/publicLimits";
import { siteUrlFrom } from "@/lib/giftCardDelivery";
import { orderForSession, startShopCardCheckout } from "@/lib/shopCard";

export const dynamic = "force-dynamic";

/**
 * Buy now / Pay by card straight from a public-shop product card or the cart
 * (lib/shopCard.ts). Returns Stripe's payment page; the order is made once
 * Stripe's webhook says it's paid.
 */
export async function POST(req: Request) {
  const limited = tooMany(req, "shop-card", { max: 12, minutes: 10 });
  if (limited) return limited;
  let body: any = {};
  try {
    body = await req.json();
  } catch {}
  const started = await startShopCardCheckout({
    items: Array.isArray(body.items) ? body.items.slice(0, 60) : [],
    discountCode: body.discountCode,
    ambassador: body.ambassador && typeof body.ambassador === "object" ? body.ambassador : null,
    from: body.from === "cart" ? "cart" : "card",
    back: body.back,
    site: siteUrlFrom(req),
  });
  if (!started.ok) return NextResponse.json({ error: started.error }, { status: started.status });
  return NextResponse.json({ ok: true, url: started.url });
}

/**
 * Back from Stripe (/paid?s=<session id>): has the webhook made the order yet?
 * Gives its pay-page token so the shopper lands on their order. Stripe session
 * ids are long and random; only someone who just paid has it.
 */
export async function GET(req: Request) {
  const limited = tooMany(req, "shop-card-back", { max: 60, minutes: 10 });
  if (limited) return limited;
  const id = new URL(req.url).searchParams.get("s") || "";
  if (!/^cs_[A-Za-z0-9_]{6,200}$/.test(id)) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const order = await orderForSession(id);
  if (!order) return NextResponse.json({ ok: true, waiting: true });
  return NextResponse.json({ ok: true, token: order.paymentToken });
}
