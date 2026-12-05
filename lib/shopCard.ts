import { getProducts, effectivePrice, isExternal } from "./storage";
import { addOrder, getOrders, type Order } from "./orders";
import { priceCart, type CartLine } from "./bundles";
import { liveBundles } from "./bundleStore";
import { reserveForOrder, returnStock } from "./stock";
import { ambassadorCodes, creditFor } from "./ambassadors";
import { findDiscountByCode, recordDiscountUse, validateDiscount, worksInPublicShop } from "./discounts";
import { isEnabled } from "./flags";
import { stripeKey, toCents, CARD_MIN } from "./cardPay";
import { brand } from "./brand";

/**
 * Pay by card / Apple Pay straight from a public-shop product card or the cart
 * ("the Apple Pay / credit card button needs to be literally at
 * the product card level itself and it needs to be in the cart").
 *
 * No order exists before payment: the shopper goes straight to Stripe Checkout,
 * which collects their email, name and shipping address (Apple Pay fills them in)
 * and offers Shipping ($10) or free Local pickup. When Stripe's signed webhook
 * says it's paid, the order is created already marked Paid by card
 * (createShopCardOrder). An abandoned payment leaves nothing behind.
 *
 * Priced exactly like /api/retail/checkout (public products only, BOGO + bundles,
 * an ambassador's code where it beats the item's own deal: no stacking). Product
 * names are never sent to Stripe.
 */

export const SHOP_SHIPPING = 10;
const MAX_CART = 400; // Stripe metadata values are at most 500 characters.

type RawItem = { productId?: unknown; quantity?: unknown };

/** Switch on and both Stripe keys set: show the Buy now buttons. Never throws. */
export async function shopCardOn(): Promise<boolean> {
  try {
    if (!stripeKey() || !(process.env.STRIPE_WEBHOOK_SECRET || "").trim()) return false;
    return await isEnabled("card_payments");
  } catch {
    return false;
  }
}

export function encodeCart(items: Array<{ productId: string; quantity: number }>): string {
  return items.map((i) => `${i.productId}:${i.quantity}`).join(",");
}

export function decodeCart(s: string): Array<{ productId: string; quantity: number }> {
  return String(s || "")
    .split(",")
    .map((part) => {
      const at = part.lastIndexOf(":");
      return { productId: part.slice(0, at), quantity: Number(part.slice(at + 1)) };
    })
    .filter((i) => i.productId && Number.isFinite(i.quantity) && i.quantity > 0);
}

type Priced = {
  orderItems: Order["items"];
  retailMap: Map<string, Awaited<ReturnType<typeof getProducts>>[number]>;
  subtotal: number;
  discount: number;
  codeAmount: number;
  code?: NonNullable<Awaited<ReturnType<typeof findDiscountByCode>>>;
  bundleSavings: number;
  bundles: Order["bundles"];
  /** What the products cost after discounts, before shipping. */
  goods: number;
};

/** Price a public-shop cart the same way /api/retail/checkout does (invoice prices, not cash-pickup sales). */
export async function priceShopCart(raw: RawItem[], codeIn: string, customerId: string): Promise<{ ok: true; priced: Priced } | { ok: false; error: string }> {
  if (!Array.isArray(raw) || !raw.length) return { ok: false, error: "Your cart is empty." };
  const products = await getProducts();
  const retailMap = new Map(products.filter(isExternal).map((p) => [p.id, p]));
  const orderItems: Order["items"] = [];
  const lines: CartLine[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const id = String(item?.productId || "");
    const product = retailMap.get(id);
    if (!product || seen.has(id)) return { ok: false, error: "One of those products is no longer available." };
    seen.add(id);
    const quantity = Math.max(1, Math.min(999, Math.floor(Number(item.quantity) || 1)));
    lines.push({ product, quantity });
    orderItems.push({ productId: product.id, productName: product.name, price: effectivePrice(product), quantity });
  }
  const bundles = await liveBundles();
  const base = priceCart(lines, bundles, null);
  let code: Priced["code"];
  const typed = codeIn.trim();
  if (typed) {
    const ambOn = await isEnabled("ambassador_pages").catch(() => false);
    const found = await findDiscountByCode(typed);
    if (found && worksInPublicShop(found, ambOn ? await ambassadorCodes() : new Set())) {
      const check = validateDiscount(found, Math.max(0, base.subtotal - base.discount), customerId);
      // A code that no longer works is simply left off (it came from an ambassador's page, not typed).
      if (check.ok) code = check.discount;
    }
  }
  const priced = code ? priceCart(lines, bundles, null, undefined, { type: code.type, value: code.value }) : base;
  const codeAmount = priced.codeSavings;
  const discount = Math.round((priced.discount + codeAmount) * 100) / 100;
  const goods = Math.max(0, Math.round((base.subtotal - discount) * 100) / 100);
  return {
    ok: true,
    priced: {
      orderItems,
      retailMap,
      subtotal: base.subtotal,
      discount,
      codeAmount,
      code: codeAmount > 0 ? code : undefined,
      bundleSavings: priced.bundleSavings,
      bundles: priced.bundles.length ? priced.bundles : undefined,
      goods,
    },
  };
}

function apiBase(): string {
  return (process.env.STRIPE_API_BASE || "https://api.stripe.com").replace(/\/$/, "");
}

function safeBack(path: unknown): string {
  const p = typeof path === "string" ? path : "";
  return p.startsWith("/") && !p.startsWith("//") && p.length < 300 && !/[\s\\]/.test(p) ? p : "/retail";
}

/**
 * Start Stripe Checkout for a public-shop cart (no order yet). `from` is "card"
 * (one product's Buy now) or "cart" (the whole cart, emptied after paying).
 */
export async function startShopCardCheckout(input: {
  items: RawItem[];
  discountCode?: unknown;
  ambassador?: { slug?: unknown; at?: unknown } | null;
  from: "card" | "cart";
  back?: unknown;
  site: string;
}): Promise<{ ok: true; url: string } | { ok: false; error: string; status: number }> {
  const key = stripeKey();
  if (!key || !(await shopCardOn())) return { ok: false, error: "Card payment isn't available right now. Please use Checkout.", status: 400 };
  const codeIn = typeof input.discountCode === "string" ? input.discountCode.slice(0, 40) : "";
  let res: Awaited<ReturnType<typeof priceShopCart>>;
  try {
    res = await priceShopCart(input.items, codeIn, "guest_card");
  } catch (err) {
    console.error("[shop card] pricing failed", err);
    return { ok: false, error: "We couldn't load today's prices. Please try again in a moment.", status: 503 };
  }
  if (!res.ok) return { ok: false, error: res.error, status: 400 };
  const p = res.priced;
  if (p.goods < CARD_MIN) return { ok: false, error: "Card payment needs at least $0.50. Please use Checkout.", status: 400 };
  const cart = encodeCart(p.orderItems);
  if (cart.length > MAX_CART) return { ok: false, error: "That's a lot of different products for one card payment. Please use Checkout.", status: 400 };
  const pickup = await isEnabled("cash_pickup").catch(() => false);
  const count = p.orderItems.reduce((n, i) => n + i.quantity, 0);
  const amb = input.ambassador && typeof input.ambassador.slug === "string" ? input.ambassador.slug.trim().toLowerCase().slice(0, 60) : "";
  const back = safeBack(input.back);
  const params: Record<string, string | number> = {
    mode: "payment",
    "line_items[0][quantity]": 1,
    "line_items[0][price_data][currency]": "usd",
    "line_items[0][price_data][unit_amount]": toCents(p.goods),
    // No product names at Stripe (same as invoice payments).
    "line_items[0][price_data][product_data][name]": `${brand.shortName || brand.name} order (${count} item${count === 1 ? "" : "s"})`,
    "shipping_address_collection[allowed_countries][0]": "US",
    "shipping_options[0][shipping_rate_data][type]": "fixed_amount",
    "shipping_options[0][shipping_rate_data][display_name]": "Shipping",
    "shipping_options[0][shipping_rate_data][fixed_amount][amount]": toCents(SHOP_SHIPPING),
    "shipping_options[0][shipping_rate_data][fixed_amount][currency]": "usd",
    "metadata[kind]": "shop",
    "metadata[cart]": cart,
    "metadata[from]": input.from,
    "metadata[pickup]": pickup ? "1" : "0",
    "payment_intent_data[description]": `${brand.shortName || brand.name} shop order`,
    success_url: `${input.site}/paid?s={CHECKOUT_SESSION_ID}${input.from === "cart" ? "&from=cart" : ""}`,
    cancel_url: `${input.site}${back}`,
  };
  if (pickup) {
    params["shipping_options[1][shipping_rate_data][type]"] = "fixed_amount";
    params["shipping_options[1][shipping_rate_data][display_name]"] = "Local pickup (free)";
    params["shipping_options[1][shipping_rate_data][fixed_amount][amount]"] = 0;
    params["shipping_options[1][shipping_rate_data][fixed_amount][currency]"] = "usd";
  }
  if (p.code) params["metadata[code]"] = p.code.code;
  if (amb) {
    params["metadata[amb]"] = amb;
    const at = Number(input.ambassador?.at);
    if (Number.isFinite(at) && at > 0) params["metadata[ambAt]"] = Math.floor(at);
  }
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) body.append(k, String(v));
  try {
    const r = await fetch(`${apiBase()}/v1/checkout/sessions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
      cache: "no-store",
    });
    const d = (await r.json().catch(() => ({}))) as { url?: string; error?: { message?: string } };
    if (!r.ok || !d.url) {
      console.error("[shop card] Stripe refused the checkout", r.status, d.error?.message);
      return { ok: false, error: "Card payment couldn't start just now. Please try again, or use Checkout.", status: 502 };
    }
    return { ok: true, url: d.url };
  } catch (err) {
    console.error("[shop card] Stripe unreachable", err);
    return { ok: false, error: "Card payment couldn't start just now. Please try again, or use Checkout.", status: 502 };
  }
}

/** Sessions being turned into orders on this server right now (same event delivered twice at once). */
const working = new Set<string>();

/** The order a shop card payment made, if it exists yet. */
export async function orderForSession(sessionId: string): Promise<Order | null> {
  if (!sessionId) return null;
  return (await getOrders()).find((o) => o.paidByCard?.sessionId === sessionId) || null;
}

/**
 * Stripe says a shop card payment (metadata.kind "shop") went through: create the
 * order, marked Paid by card. If the amount Stripe took doesn't match what the
 * cart costs now, the order is still created (they paid) but left Pending, with
 * the payment recorded, so staff can check it.
 */
export async function createShopCardOrder(s: any): Promise<{ order: Order; duplicate?: boolean; mismatch?: boolean } | { error: string }> {
  const sessionId = String(s?.id || "");
  if (!sessionId) return { error: "no session id" };
  const existing = await orderForSession(sessionId);
  if (existing) return { order: existing, duplicate: true };
  if (working.has(sessionId)) return { error: "busy" };
  working.add(sessionId);
  try {
    const md = s.metadata || {};
    const details = s.customer_details || {};
    const ship = s.collected_information?.shipping_details || s.shipping_details || null;
    const email = String(details.email || "").trim().toLowerCase();
    const name = String(details.name || ship?.name || "").trim() || email.split("@")[0] || "Card customer";
    const a = ship?.address || details.address || null;
    const address =
      a && a.line1 && a.city && a.state && a.postal_code
        ? { addressLine1: String(a.line1), addressLine2: a.line2 ? String(a.line2) : undefined, city: String(a.city), state: String(a.state), postalCode: String(a.postal_code) }
        : undefined;
    const shipCents = Number(s.shipping_cost?.amount_total ?? s.total_details?.amount_shipping ?? toCents(SHOP_SHIPPING));
    const pickup = md.pickup === "1" && shipCents === 0;
    const shippingCost = pickup ? 0 : shipCents / 100;
    const customerId = `guest_${email || sessionId}`;

    const res = await priceShopCart(decodeCart(md.cart), String(md.code || ""), customerId);
    const paidCents = Number(s.amount_total);
    const amount = paidCents / 100;
    const card = { at: Date.now(), sessionId, paymentIntent: typeof s.payment_intent === "string" ? s.payment_intent : undefined, amount };
    const p = res.ok ? res.priced : null;
    const total = p ? Math.round((p.goods + shippingCost) * 100) / 100 : amount;
    const matches = !!p && String(s.currency || "").toLowerCase() === "usd" && toCents(total) === paidCents;

    const stock = p ? await reserveForOrder(p.orderItems, p.retailMap) : { items: [] as Order["items"], stockTaken: undefined };
    const ambassador = md.amb
      ? await creditFor({ ref: { slug: String(md.amb), at: Number(md.ambAt) || Date.now() }, discountCode: p?.code?.code, email, pastOrders: getOrders })
      : p?.code
        ? await creditFor({ discountCode: p.code.code, email, pastOrders: getOrders })
        : undefined;
    const order = await addOrder({
      userId: customerId,
      userName: name.slice(0, 120),
      userEmail: email,
      items: stock.items,
      stockTaken: stock.stockTaken,
      shippingAddress: address,
      shippingMethod: pickup ? "pickup" : "ship",
      shippingCost,
      subtotal: p ? p.subtotal : amount,
      discount: p && p.discount > 0 ? p.discount : undefined,
      discountCode: p?.code?.code,
      discountAmount: p && p.codeAmount > 0 ? p.codeAmount : undefined,
      discountType: p?.code?.type,
      bundleSavings: p && p.bundleSavings > 0 ? p.bundleSavings : undefined,
      bundles: p?.bundles,
      total,
      note: [details.phone ? `Phone: ${details.phone}` : "", "Paid by card from the shop"].filter(Boolean).join(" · "),
      isInquiry: false,
      paymentMethod: "invoice",
      source: "retail",
      status: matches ? "paid" : "pending",
      ...(matches ? { paidAt: card.at } : {}),
      paidByCard: card,
      // Paid, just not the amount expected: no "please pay" reminders while staff check it.
      ...(matches ? {} : { remindersOff: true }),
      ...(ambassador ? { ambassador } : {}),
    }).catch(async (err) => {
      if (stock.stockTaken) await returnStock(stock.stockTaken).catch(() => {});
      throw err;
    });
    if (p?.code && p.codeAmount > 0) await recordDiscountUse(p.code.id, customerId, order.id, p.codeAmount).catch((err) => console.error("[shop card] code use", err));
    return { order, mismatch: !matches };
  } finally {
    working.delete(sessionId);
  }
}
