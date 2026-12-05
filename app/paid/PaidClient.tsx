"use client";

import { useEffect, useState } from "react";

const CART_KEY = "fp_retail_cart_v1";

/**
 * Back from Stripe after paying by card straight from the shop (lib/shopCard.ts).
 * Stripe's webhook makes the order a moment later: look every 2s for about
 * half a minute, then go to the order's own page, which shows it paid.
 */
export default function PaidClient() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const s = q.get("s") || "";
    // Paid for the whole cart: empty it.
    if (q.get("from") === "cart") {
      try { localStorage.removeItem(CART_KEY); } catch {}
    }
    let tries = 0;
    let stop = false;
    async function look() {
      if (stop) return;
      tries++;
      try {
        const r = await fetch(`/api/retail/card?s=${encodeURIComponent(s)}`, { cache: "no-store" });
        const d = await r.json().catch(() => ({}));
        if (d.token) {
          window.location.replace(`/pay/${encodeURIComponent(d.token)}?card=done`);
          return;
        }
        if (r.status === 404) { setSlow(true); return; }
      } catch {}
      if (tries >= 15) { setSlow(true); return; }
      setTimeout(look, 2000);
    }
    look();
    return () => { stop = true; };
  }, []);
  return (
    <div className="pay-shell">
      <div className="pay-card fade-rise">
        <div className="logo-mark" aria-hidden="true" style={{ margin: "0 auto 1rem" }}>
          <span></span><span></span><span></span><span></span>
        </div>
        <div className="pay-check" aria-hidden="true">✓</div>
        <h1 className="pay-title">Thank you!</h1>
        <p className="pay-muted">
          {slow ? (
            <>
              Your card payment went through. Your receipt with your order number is on its way to your inbox.
              There&rsquo;s no need to pay again.
            </>
          ) : (
            <>Your card payment went through. We&rsquo;re saving your order now; this page updates by itself in a few seconds.</>
          )}
        </p>
        <a className="submit pay-back-shop" href="/retail">
          Back to the shop
        </a>
      </div>
    </div>
  );
}
