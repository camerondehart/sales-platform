"use client";

import { useState } from "react";
import { ambassadorRef } from "@/lib/ambassadorRef";
import PayMarks from "@/app/components/PayMarks";

/**
 * Buy now by card / Apple Pay / Google Pay, straight from a shop product card or
 * the cart (lib/shopCard.ts). Goes right to Stripe's secure
 * payment page, which asks for email, address and Shipping or Local pickup.
 */
export default function BuyNowCard({
  items,
  from,
  className = "card-buy",
  label,
  total,
}: {
  items: Array<{ productId: string; quantity: number }>;
  from: "card" | "cart";
  className?: string;
  label?: string;
  /** Shown on the cart's button. */
  total?: number;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function go(e: React.MouseEvent) {
    e.stopPropagation();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const ref = ambassadorRef();
      const r = await fetch("/api/retail/card", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items, from, ambassador: ref, discountCode: ref?.code, back: window.location.pathname + window.location.search }),
      });
      const d = await r.json().catch(() => ({}));
      if (r.ok && d.url) {
        window.location.href = d.url;
        return;
      }
      setError(d.error || "Card payment couldn't start just now. Please try again.");
    } catch {
      setError("Network error. Please try again.");
    }
    setBusy(false);
  }
  return (
    <>
      <button type="button" className={className} onClick={go} disabled={busy} aria-label={label || "Buy now with card, Apple Pay or Google Pay"}>
        {busy ? (
          "Opening…"
        ) : (
          <>
            <span className="card-buy-main">{label || "Buy now"}{typeof total === "number" ? ` · $${total.toFixed(2)}` : ""}</span>
            <PayMarks />
          </>
        )}
      </button>
      {error && <div className="card-buy-error" onClick={(e) => e.stopPropagation()}>{error}</div>}
    </>
  );
}
