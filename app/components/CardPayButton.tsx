"use client";

import { useState } from "react";

/**
 * Pay by card / Apple Pay / Google Pay (lib/cardPay.ts). Asks the site for a
 * Stripe payment page for this order and goes there; Stripe sends the
 * customer back to /pay/<token> when they're done.
 */
export default function CardPayButton({ token, total, label }: { token: string; total?: number; label?: string }) {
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
  return (
    <div className="card-pay">
      <button type="button" className="card-pay-btn" onClick={go} disabled={busy}>
        {busy ? "Opening secure checkout…" : label || `Pay${typeof total === "number" ? ` $${total.toFixed(2)}` : ""} by card`}
      </button>
      <div className="card-pay-kinds" aria-hidden="true">
        <span>Card</span><span>Apple Pay</span><span>Google Pay</span>
      </div>
      <div className="card-pay-note">Secure checkout by Stripe. We never see your card number, and your order is marked paid automatically.</div>
      {error && <div className="gate-error" style={{ marginTop: "0.6rem" }}>{error}</div>}
    </div>
  );
}
