"use client";

import { useEffect, useState } from "react";
import BuyNowCard from "@/app/components/BuyNowCard";
import CardPayButton from "@/app/components/CardPayButton";
import PayMarks from "@/app/components/PayMarks";
import { CART_KEYS, EVT_CARD_CHECKOUT, SHOP_PATH, type CardPayOffer, type ShopEventDetail } from "@/lib/assistant/shared";

type Line = { productId: string; quantity: number };

function savedCart(shop: "members" | "public"): Line[] {
  try {
    const raw = JSON.parse(localStorage.getItem(CART_KEYS[shop]) || "[]");
    return Array.isArray(raw) ? raw.filter((i) => i?.productId && i.quantity > 0).map((i) => ({ productId: String(i.productId), quantity: Number(i.quantity) })) : [];
  } catch {
    return [];
  }
}

/**
 * The Concierge's Pay by card button (show_card_checkout).
 * The server decides whether card is allowed; this only shows what it sent.
 * - Public cart: straight to Stripe with what's in the cart (same as the cart drawer's Pay now).
 * - Members' cart: opens checkout with Pay by card chosen (on the shop page, or /gallery?checkout=card).
 * - An unpaid order: the pay page's own card button.
 */
export default function ChatCardPay({ offer, onLeave }: { offer: CardPayOffer; onLeave?: () => void }) {
  const [cart, setCart] = useState<Line[] | null>(null);
  useEffect(() => {
    if (offer.kind !== "cart") return;
    const read = () => setCart(savedCart(offer.shop));
    read();
    // The shop on screen saves its cart on every change; keep the button in step.
    const t = window.setInterval(read, 1500);
    return () => window.clearInterval(t);
  }, [offer]);

  if (offer.kind === "order") {
    return (
      <div className="as-pay" aria-label={`Pay order ${offer.ref} by card`}>
        <div className="as-pay-kicker">Order #{offer.ref}</div>
        <CardPayButton token={offer.token} total={offer.total} gift={offer.gift} />
      </div>
    );
  }
  if (cart === null) return null;
  if (cart.length === 0) {
    return <div className="as-pay as-pay-empty">Your cart is empty. Add something first, then tap Pay by card.</div>;
  }
  if (offer.shop === "public") {
    return (
      <div className="as-pay">
        <BuyNowCard items={cart} from="cart" className="buy-alt" label="Pay by card" />
      </div>
    );
  }
  const go = () => {
    const d: ShopEventDetail = { shop: "members" };
    window.dispatchEvent(new CustomEvent(EVT_CARD_CHECKOUT, { detail: d }));
    if (d.handled) onLeave?.();
    else window.location.href = `${SHOP_PATH.members}?checkout=card`;
  };
  return (
    <div className="as-pay">
      <button type="button" className="buy-alt" onClick={go}>
        <span className="card-buy-main">Pay by card</span>
        <PayMarks />
      </button>
    </div>
  );
}
