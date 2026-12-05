"use client";

import { useState } from "react";
import { brand } from "@/lib/brand";
import GiftCardArt from "./GiftCardArt";
import { giftMoney, giftSendLabel } from "@/lib/giftCardRules";
import type { GiftDesign } from "@/lib/giftDesign";

export type WalletCard = {
  id: string;
  code: string;
  kind: "gift" | "bonus" | "credit";
  amount: number;
  balance: number;
  occasion: string;
  toName: string;
  fromName: string;
  note?: string;
  design?: GiftDesign;
  state: "awaiting" | "active" | "void";
  deliveredAt?: number;
  redeemedAt?: number;
  link: string;
};
export type SentCard = { id: string; amount: number; occasion: string; toName: string; state: "awaiting" | "active" | "void"; createdAt: number; deliveredAt?: number; /** Scheduled send (waiting cards only). */ sendAt?: number; paid?: boolean };
export type AccountCredit = { balance: number; entries: Array<{ at: number; amount: number; note: string }> };
export type GiftData = { enabled: boolean; balance: number; cards: WalletCard[]; sent: SentCard[]; credit?: AccountCredit; canRedeem?: boolean };

const creditDay = (ms: number) => new Date(ms).toLocaleDateString("en-US", { timeZone: brand.timezone, month: "short", day: "numeric" });

const SEEN_KEY = "fp_gift_seen";
/** Cards this device has already shown with the envelope. */
export function seenGiftIds(): string[] {
  try {
    return JSON.parse(localStorage.getItem(SEEN_KEY) || "[]");
  } catch {
    return [];
  }
}
export function markGiftsSeen(ids: string[]) {
  try {
    const all = Array.from(new Set([...seenGiftIds(), ...ids])).slice(-200);
    localStorage.setItem(SEEN_KEY, JSON.stringify(all));
  } catch {
    /* private mode: they'll see the envelope again, that's fine */
  }
}

const sentState = (s: SentCard) =>
  s.state === "active" ? "Delivered" : s.state === "awaiting" ? (s.sendAt ? `${s.paid ? "Scheduled" : "Waiting for payment, sends"} ${giftSendLabel(s.sendAt)}` : "Waiting for payment") : "Cancelled";

// Account → Gift cards: balance, account credit, each card (new ones come out
// of their envelope) with Redeem to my account, claim by code, cards sent.
export default function GiftWallet({ data, fresh, onClose, onChanged }: { data: GiftData; fresh: string[]; onClose: () => void; onChanged: () => void }) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  // "Redeem to my account" (switch account_credit): one card at a time, asks once.
  const [redeeming, setRedeeming] = useState<string | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const [redeemMsg, setRedeemMsg] = useState<{ id: string; ok: boolean; text: string } | null>(null);

  async function redeem(c: WalletCard) {
    setRedeeming(c.id);
    setRedeemMsg(null);
    try {
      const res = await fetch("/api/gift-cards", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "redeem", id: c.id }) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || "That didn't work. Please try again.");
      setRedeemMsg({ id: c.id, ok: true, text: `${giftMoney(d.amount)} added to your account credit.` });
      setAsking(null);
      onChanged();
    } catch (err) {
      setRedeemMsg({ id: c.id, ok: false, text: err instanceof Error ? err.message : "That didn't work. Please try again." });
    }
    setRedeeming(null);
  }

  async function claim(e: React.FormEvent) {
    e.preventDefault();
    if (!code.trim()) return;
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/gift-cards", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "claim", code }) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || "That code didn't work.");
      setMsg({ ok: true, text: `Added: ${giftMoney(d.card.balance)} is ready to spend.` });
      setCode("");
      onChanged();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : "That code didn't work." });
    }
    setBusy(false);
  }

  const live = data.cards.filter((c) => c.state === "active");
  const credit = data.credit;
  const showCredit = !!credit && (credit.balance > 0 || credit.entries.length > 0 || !!data.canRedeem);
  return (
    <div className="history-backdrop" onClick={onClose}>
      <div className="history-modal" onClick={(e) => e.stopPropagation()}>
        <button className="history-close" onClick={onClose} aria-label="Close">×</button>
        <div className="history-header">
          <div className="history-kicker">Gift cards</div>
          <h2 className="history-name">{fresh.length ? "You've got a gift card! 🎁" : "Your gift cards"}</h2>
        </div>
        <div className="history-body">
          <div className="gift-wallet-total">
            Balance to spend
            <strong>{giftMoney(data.balance)}</strong>
            <span style={{ fontSize: "0.85rem", color: "var(--ink-soft)" }}>Comes off automatically at checkout.</span>
          </div>
          {showCredit && credit && (
            <div className="gift-credit">
              <div className="gift-credit-head">
                <span>Account credit</span>
                <strong>{giftMoney(credit.balance)}</strong>
              </div>
              <div className="gift-credit-sub">
                {credit.entries.length ? "Comes off automatically at checkout, with your gift cards. Never expires." : "Press Redeem to my account on a card to move its balance here."}
              </div>
              {credit.entries.length > 0 && (
                <details className="gift-credit-log">
                  <summary>History</summary>
                  {credit.entries.map((e, i) => (
                    <div key={i} className="gift-credit-row">
                      <span>{creditDay(e.at)} · {e.note}</span>
                      <span className={e.amount >= 0 ? "plus" : "minus"}>{e.amount >= 0 ? "+" : "−"}{giftMoney(Math.abs(e.amount))}</span>
                    </div>
                  ))}
                </details>
              )}
            </div>
          )}
          {live.length === 0 ? (
            <div className="history-empty">No gift cards yet.</div>
          ) : (
            <div className="gift-wallet-list">
              {live.map((c) => (
                <div key={c.id} className="gift-wallet-item">
                  <GiftCardArt occasion={c.occasion} design={c.design} amount={c.amount} toName={c.toName} fromName={c.fromName} bonus={c.kind === "bonus"} reveal={fresh.includes(c.id)} />
                  {c.note && <div className="gift-wallet-note">“{c.note}” — {c.fromName}</div>}
                  {c.redeemedAt ? (
                    <div className="gift-wallet-meta">
                      <span>Redeemed to your account credit</span>
                      <span>{creditDay(c.redeemedAt)}</span>
                    </div>
                  ) : (
                    <div className="gift-wallet-meta">
                      <span>{c.balance < c.amount ? `${giftMoney(c.balance)} left of ${giftMoney(c.amount)}` : `${giftMoney(c.balance)} to spend`}</span>
                      <code>{c.code}</code>
                    </div>
                  )}
                  {data.canRedeem && !c.redeemedAt && c.balance > 0 && (
                    asking === c.id ? (
                      <div className="gift-redeem-ask">
                        <span>Move {giftMoney(c.balance)} to your account credit? The code stops working on its own.</span>
                        <div className="gift-redeem-btns">
                          <button type="button" className="gift-btn" onClick={() => redeem(c)} disabled={redeeming === c.id}>{redeeming === c.id ? "Redeeming…" : "Yes, redeem"}</button>
                          <button type="button" className="gift-btn gift-btn-ghost" onClick={() => setAsking(null)} disabled={redeeming === c.id}>Not now</button>
                        </div>
                      </div>
                    ) : (
                      <button type="button" className="gift-btn gift-redeem-btn" onClick={() => { setAsking(c.id); setRedeemMsg(null); }}>Redeem to my account</button>
                    )
                  )}
                  {redeemMsg?.id === c.id && <div className={`gift-redeem-msg${redeemMsg.ok ? " ok" : ""}`}>{redeemMsg.text}</div>}
                </div>
              ))}
            </div>
          )}

          <div className="gift-section-title">Have a code?</div>
          <form className="gift-claim" onSubmit={claim}>
            <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="GIFT-XXXX-XXXX" aria-label="Gift card code" />
            <button type="submit" disabled={busy || !code.trim()}>{busy ? "Adding…" : "Add"}</button>
          </form>
          {msg && <div style={{ marginTop: "0.5rem", fontSize: "0.88rem", color: msg.ok ? "var(--accent-strong)" : "var(--danger-strong)" }}>{msg.text}</div>}

          <div className="gift-section-title">Send one</div>
          <a className="gift-btn" href="/gift-cards">🎁 Send a gift card</a>

          {data.sent.length > 0 && (
            <>
              <div className="gift-section-title">Cards you&apos;ve sent</div>
              {data.sent.map((s) => (
                <div key={s.id} className="gift-sent-row">
                  <span>{giftMoney(s.amount)} for {s.toName}</span>
                  <span style={{ color: s.state === "active" ? "var(--accent-strong)" : "var(--ink-soft)" }}>{sentState(s)}</span>
                </div>
              ))}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
