"use client";

import { useState } from "react";
import { giftMoney } from "@/lib/giftCardRules";

// "Redeem to my account" on the card's own page (switch account_credit,
//): moves what's left on the card into the signed-in member's
// account credit. The page's token says which card.
export default function RedeemButton({ token, balance }: { token: string; balance: number }) {
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ amount: number; credit: number } | null>(null);
  const [error, setError] = useState("");

  async function redeem() {
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/gift-cards", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "redeem", token }) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || "That didn't work. Please try again.");
      setDone({ amount: d.amount, credit: d.credit });
    } catch (err) {
      setError(err instanceof Error ? err.message : "That didn't work. Please try again.");
    }
    setBusy(false);
  }

  if (done)
    return (
      <div className="gift-open-redeemed" role="status">
        {giftMoney(done.amount)} is now in your account credit (balance {giftMoney(done.credit)}). It comes off automatically at checkout.
      </div>
    );
  return (
    <div className="gift-open-redeem">
      <button type="button" className="gift-btn" onClick={redeem} disabled={busy}>
        {busy ? "Redeeming…" : `Redeem ${giftMoney(balance)} to my account`}
      </button>
      {error && <div className="gift-redeem-msg">{error}</div>}
    </div>
  );
}
