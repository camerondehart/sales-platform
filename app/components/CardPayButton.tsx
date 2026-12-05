"use client";

import { useState } from "react";
import PayMarks from "@/app/components/PayMarks";
import { brand } from "@/lib/brand";

/** Pay by card for a member order goes through a gift card (lib/cardGift.ts): what it costs and what's left after. */
export type CardGiftPlan = { charge: number; leftover: number };

/** "$25.00 gift card covers your $22.50 order, $2.50 stays on your card." */
export function CardGiftNote({ gift, total }: { gift: CardGiftPlan; total: number }) {
  return (
    <div className="card-gift-note">
      Card payments for members&rsquo; products go through a {brand.shortName || brand.name} gift card, in whole $5 amounts. Your card is charged{" "}
      <strong>${gift.charge.toFixed(2)}</strong>
      {gift.leftover > 0 ? (
        <>
          : <strong>${total.toFixed(2)}</strong> pays this order and <strong>${gift.leftover.toFixed(2)}</strong> stays on your gift card for next time.
        </>
      ) : (
        <>, exactly this order.</>
      )}
    </div>
  );
}

/**
 * Pay by card / Apple Pay / Google Pay (lib/cardPay.ts). Asks the site for a
 * Stripe payment page for this order and goes there; Stripe sends the
 * customer back to /pay/<token> when they're done. With `gift`, a member
 * order paid through a gift card: sage button, and the note says how.
 */
export default function CardPayButton({ token, total, label, gift }: { token: string; total?: number; label?: string; gift?: CardGiftPlan }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function go() {
    setBusy(true);
    setError("");
    try {
      const r = await fetch("/api/pay/card", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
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
  if (gift) {
    return (
      <div className="card-pay card-pay-gift">
        <button type="button" className="buy-alt" onClick={go} disabled={busy}>
          {busy ? (
            "Opening secure checkout…"
          ) : (
            <>
              <span className="card-buy-main">{label || `Pay $${gift.charge.toFixed(2)} by card`}</span>
              <PayMarks />
            </>
          )}
        </button>
        {typeof total === "number" && <CardGiftNote gift={gift} total={total} />}
        <div className="card-pay-note">Secure checkout by Stripe. We never see your card number, and your order is marked paid automatically.</div>
        {error && <div className="gate-error" style={{ marginTop: "0.6rem" }}>{error}</div>}
      </div>
    );
  }
  return (
    <div className="card-pay">
      <button type="button" className="buy-alt" onClick={go} disabled={busy}>
        {busy ? (
          "Opening secure checkout…"
        ) : (
          <>
            <span className="card-buy-main">{label || `Pay${typeof total === "number" ? ` $${total.toFixed(2)}` : ""} by card`}</span>
            <PayMarks />
          </>
        )}
      </button>
      <div className="card-pay-note">Secure checkout by Stripe. We never see your card number, and your order is marked paid automatically.</div>
      {error && <div className="gate-error" style={{ marginTop: "0.6rem" }}>{error}</div>}
    </div>
  );
}
