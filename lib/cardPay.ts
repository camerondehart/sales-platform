import crypto from "crypto";
import type { Order } from "./orders";

/**
 * Card, Apple Pay and Google Pay through Stripe Checkout.
 *
 * The customer is sent to Stripe's own hosted payment page, so no card number
 * ever reaches this site. Stripe tells us the order is paid through a signed
 * webhook (app/api/webhooks/stripe), which marks the order Paid.
 *
 * Which orders can be paid by card (the rule): only orders made up of
 * publicly available products (visibility "external" or "both"), and gift
 * card purchases. A member's order with any members-only product keeps the
 * usual Venmo / Zelle / cash choices.
 *
 * Env: STRIPE_SECRET_KEY (sk_test_… until live keys are added),
 * STRIPE_WEBHOOK_SECRET (whsec_…). STRIPE_API_BASE is for the test mock only.
 * No Stripe package: two plain HTTPS calls are all this needs.
 */

/** Stripe won't take a card charge below 50 cents. */
export const CARD_MIN = 0.5;

export function stripeKey(): string {
  return (process.env.STRIPE_SECRET_KEY || "").trim();
}

function apiBase(): string {
  return (process.env.STRIPE_API_BASE || "https://api.stripe.com").replace(/\/$/, "");
}

export const toCents = (dollars: number) => Math.round(dollars * 100);

type ProductLike = { id: string; visibility?: "internal" | "external" | "both"; retail?: boolean };

function isPublic(p: ProductLike): boolean {
  const v = p.visibility || (p.retail ? "both" : "internal");
  return v === "external" || v === "both";
}

/**
 * Can this order be paid by card right now? Pure: the caller passes the
 * catalog. Gift card purchases always can; every other order only when every
 * item is a product sold in the public shop.
 */
export function cardEligible(order: Pick<Order, "status" | "total" | "isInquiry" | "paymentMethod" | "shippingMethod" | "giftCardOrder" | "items">, products: ProductLike[]): boolean {
  if (order.status !== "pending" || order.isInquiry) return false;
  if (!(order.total >= CARD_MIN)) return false;
  // Cash at pickup was the customer's choice: nothing to pay online.
  if (order.paymentMethod === "cash" && order.shippingMethod === "pickup") return false;
  if (order.giftCardOrder) return true;
  if (!order.items?.length) return false;
  const byId = new Map(products.map((p) => [p.id, p]));
  return order.items.every((i) => {
    const p = byId.get(i.productId);
    return !!p && isPublic(p);
  });
}

function form(params: Record<string, string | number | undefined>): string {
  const out = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") out.append(k, String(v));
  return out.toString();
}

/**
 * Start a Stripe Checkout payment for the order's total and return the URL to
 * send the customer to. Payment methods (card, Apple Pay, Google Pay, Link)
 * come from the Stripe dashboard. The idempotency key means a double tap
 * gets the same payment page instead of a second one.
 */
export async function startCardCheckout(order: Order, site: string): Promise<{ ok: true; url: string; id: string } | { ok: false; error: string }> {
  const key = stripeKey();
  if (!key) return { ok: false, error: "Card payments aren't set up yet." };
  const ref = order.id.slice(-6).toUpperCase();
  const cents = toCents(order.total);
  const back = `${site}/pay/${order.paymentToken}`;
  const body = form({
    mode: "payment",
    "line_items[0][quantity]": 1,
    "line_items[0][price_data][currency]": "usd",
    "line_items[0][price_data][unit_amount]": cents,
    "line_items[0][price_data][product_data][name]": order.giftCardOrder ? `Gift card order #${ref}` : `Order #${ref}`,
    client_reference_id: order.id,
    "metadata[orderId]": order.id,
    "metadata[ref]": ref,
    "payment_intent_data[metadata][orderId]": order.id,
    "payment_intent_data[description]": `Order #${ref}`,
    customer_email: /\S+@\S+\.\S+/.test(order.userEmail || "") ? order.userEmail : undefined,
    success_url: `${back}?card=done`,
    cancel_url: back,
  });
  try {
    const r = await fetch(`${apiBase()}/v1/checkout/sessions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/x-www-form-urlencoded",
        // Same order + amount within 24h = the same payment page.
        "Idempotency-Key": `fp_${order.id}_${cents}`,
      },
      body,
      cache: "no-store",
    });
    const d = (await r.json().catch(() => ({}))) as { id?: string; url?: string; error?: { message?: string } };
    if (!r.ok || !d.url || !d.id) {
      console.error("[card] Stripe refused the checkout", r.status, d.error?.message);
      return { ok: false, error: "Card payment couldn't start just now. Please try again, or pay with Venmo or Zelle." };
    }
    return { ok: true, url: d.url, id: d.id };
  } catch (err) {
    console.error("[card] Stripe unreachable", err);
    return { ok: false, error: "Card payment couldn't start just now. Please try again, or pay with Venmo or Zelle." };
  }
}

/**
 * Check a Stripe webhook's `Stripe-Signature` header ("t=…,v1=…"): HMAC-SHA256
 * of "<t>.<raw body>" with the endpoint's signing secret, at most 5 minutes old.
 */
export function verifyStripeSignature(rawBody: string, header: string, secret: string, nowSec = Math.floor(Date.now() / 1000)): boolean {
  if (!secret || !header) return false;
  let t = "";
  const sigs: string[] = [];
  for (const part of header.split(",")) {
    const [k, v] = part.split("=", 2).map((s) => (s || "").trim());
    if (k === "t") t = v;
    else if (k === "v1" && v) sigs.push(v);
  }
  const ts = Number(t);
  if (!t || !Number.isFinite(ts) || Math.abs(nowSec - ts) > 5 * 60 || !sigs.length) return false;
  const expected = crypto.createHmac("sha256", secret).update(`${t}.${rawBody}`).digest();
  return sigs.some((s) => {
    if (!/^[0-9a-f]+$/i.test(s)) return false;
    const got = Buffer.from(s, "hex");
    return got.length === expected.length && crypto.timingSafeEqual(got, expected);
  });
}

/**
 * Should this order show the Pay by card button? Switch on, Stripe keys set,
 * and the order qualifies (cardEligible). Never throws.
 */
export async function cardOffered(order: Order): Promise<boolean> {
  try {
    if (!stripeKey() || !(process.env.STRIPE_WEBHOOK_SECRET || "").trim()) return false;
    const { isEnabled } = await import("./flags");
    if (!(await isEnabled("card_payments"))) return false;
    if (order.giftCardOrder) return cardEligible(order, []);
    const { getCatalog } = await import("./storage");
    return cardEligible(order, await getCatalog());
  } catch {
    return false;
  }
}
