"use client";

// Refunds in the order window, and the cancel choice for orders paid by card
// through a gift card (lib/refunds.ts). Every refund has a
// confirm step that says exactly what will happen before any money moves.

import { useEffect, useState } from "react";
import type { Order, OrderRefund } from "@/lib/orders";
import Glyph from "./Glyph";
import { brand } from "@/lib/brand";

type Plan = {
  kind: "card" | "offsite" | "none";
  orderId: string;
  chargeId?: string;
  memberId?: string;
  charged: number;
  refunded: number;
  max: number;
  unspent?: number;
  spentOnOrder?: number;
  refunds: OrderRefund[];
  why?: string;
};

const money = (n: number) => `$${(Math.round(n * 100) / 100).toFixed(2)}`;
const when = (ms: number) => new Date(ms).toLocaleString("en-US", { timeZone: brand.timezone, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

async function loadPlan(orderId: string): Promise<Plan | null> {
  try {
    const r = await fetch(`/api/admin/orders/refund?orderId=${encodeURIComponent(orderId)}`, { cache: "no-store" });
    const d = await r.json().catch(() => ({}));
    return r.ok && d.plan ? (d.plan as Plan) : null;
  } catch {
    return null;
  }
}

export function RefundBox({ order, autoOpen, onRefunded }: { order: Order; autoOpen?: boolean; onRefunded?: () => void }) {
  const [plan, setPlan] = useState<Plan | null>(null);
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    let live = true;
    loadPlan(order.id).then((p) => {
      if (!live) return;
      setPlan(p);
      if (autoOpen && p && p.max > 0) {
        setOpen(true);
        setAmount(p.max.toFixed(2));
      }
    });
    return () => { live = false; };
  }, [order.id, order.status, order.refunds?.length, autoOpen]);

  if (!plan || (plan.kind === "none" && !plan.refunds.length)) return null;
  const isCard = plan.kind === "card";
  const n = Math.round(Number(amount) * 100) / 100;
  const valid = n > 0 && n <= plan.max + 0.001;
  const first = (order.userName || "the customer").split(/\s+/)[0];
  const fromCard = isCard && plan.unspent !== undefined ? Math.min(n, plan.unspent) : 0;

  async function send() {
    setBusy(true);
    setMsg(null);
    try {
      const r = await fetch("/api/admin/orders/refund", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId: order.id, amount: n, reason }),
      });
      const d = await r.json().catch(() => ({}));
      if (r.ok && d.ok) {
        setPlan(d.plan);
        setOpen(false);
        setConfirming(false);
        setReason("");
        setMsg({ ok: true, text: isCard ? `Refunded ${money(n)} to the card.${d.emailed ? ` ${first} has been emailed.` : " The email to the customer didn't send."}` : `Noted ${money(n)} refunded off-site.` });
        onRefunded?.();
      } else {
        if (d.plan) setPlan(d.plan);
        setConfirming(false);
        setMsg({ ok: false, text: d.error || "The refund didn't go through." });
      }
    } catch {
      setMsg({ ok: false, text: "Network error. Nothing was refunded; check the order before trying again." });
    }
    setBusy(false);
  }

  return (
    <div className="refund-box" data-refund-kind={plan.kind}>
      <div className="refund-head"><Glyph name="refresh" /> Refunds</div>
      {isCard && (
        <div className="refund-sum">
          Charged {money(plan.charged)} by card (Stripe){plan.refunded > 0 ? ` · ${money(plan.refunded)} refunded` : ""}
          {plan.unspent !== undefined && (
            <> · {money(plan.unspent)} unspent on the gift card{plan.spentOnOrder ? `, ${money(plan.spentOnOrder)} spent on this order` : ""}</>
          )}
        </div>
      )}
      {plan.kind === "offsite" && (
        <div className="refund-sum">Paid by Venmo, Zelle or cash, so it can&apos;t be refunded from here. Refund it there yourself, then note it here so the order shows it.</div>
      )}
      {plan.refunds.length > 0 && (
        <ul className="refund-trail">
          {plan.refunds.map((r) => (
            <li key={r.id}>
              <span>
                {when(r.at)} · {r.method === "card" ? "To card" : "Off-site"}
                {r.onCancel ? " (order cancelled)" : ""}
                {r.fromCard ? ` · ${money(r.fromCard)} off the gift card` : ""}
                {r.reason ? ` · ${r.reason}` : ""}
                {r.by ? <em> · {r.by === "admin" ? "staff" : r.by}</em> : null}
              </span>
              <strong>−{money(r.amount)}</strong>
            </li>
          ))}
        </ul>
      )}
      {plan.max > 0 && !open && (
        <button type="button" className="refund-open" onClick={() => { setOpen(true); setAmount(plan.max.toFixed(2)); setMsg(null); }}>
          {isCard ? "Refund to card…" : "Note a refund made off-site…"}
        </button>
      )}
      {plan.max <= 0 && plan.why && <div className="refund-why">{plan.why}</div>}
      {open && !confirming && (
        <div className="refund-form">
          <label>
            Amount <small>(up to {money(plan.max)})</small>
            <input type="number" inputMode="decimal" min="0.01" step="0.01" max={plan.max} value={amount} onChange={(e) => setAmount(e.target.value)} aria-label="Refund amount" />
          </label>
          <label>
            Reason <small>(for staff, optional)</small>
            <input type="text" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Item out of stock" aria-label="Refund reason" />
          </label>
          <div className="refund-actions">
            <button type="button" className="refund-go" disabled={!valid} onClick={() => setConfirming(true)}>Review refund</button>
            <button type="button" className="ap-linkbtn" onClick={() => { setOpen(false); setMsg(null); }}>Cancel</button>
          </div>
          {!valid && amount !== "" && <div className="refund-why">Enter an amount from $0.01 to {money(plan.max)}.</div>}
        </div>
      )}
      {open && confirming && (
        <div className="refund-confirm" role="alertdialog" aria-label="Confirm refund">
          <p>
            {isCard ? (
              <>Refund <strong>{money(n)}</strong> to {first}&apos;s card through Stripe? This sends real money back and can&apos;t be undone. {first} gets an email.{fromCard > 0 ? <> {money(fromCard)} comes off the gift card first, so it can&apos;t be spent too.</> : null}</>
            ) : (
              <>Note that you refunded <strong>{money(n)}</strong> to {first} yourself (Venmo, Zelle or cash)? No money moves from here.</>
            )}
          </p>
          <div className="refund-actions">
            <button type="button" className="refund-yes" disabled={busy} onClick={send}>{busy ? "Refunding…" : isCard ? `Yes, refund ${money(n)}` : `Yes, note ${money(n)}`}</button>
            <button type="button" className="ap-linkbtn" disabled={busy} onClick={() => setConfirming(false)}>Back</button>
          </div>
        </div>
      )}
      {msg && <div className={msg.ok ? "refund-ok" : "refund-err"} role="status">{msg.text}</div>}
    </div>
  );
}

/**
 * Cancelling a member order paid by card through a gift card: ask what happens
 * to the money. Keep it on their gift card (as before) or refund it to their card.
 */
export function CancelChoice({ order, onPick, onClose }: { order: Order; onPick: (money: "credit" | "refund") => void; onClose: () => void }) {
  const [plan, setPlan] = useState<Plan | null>(null);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    loadPlan(order.id).then((p) => { setPlan(p); setLoaded(true); });
  }, [order.id]);
  const ref = order.id.slice(-6).toUpperCase();
  const first = (order.userName || "the member").split(/\s+/)[0];
  const applied = order.paidByCard?.applied || 0;
  const code = order.paidByCard?.giftCard || "";
  // After the cancel, the order's part goes back on the card; a refund can take what's then unspent.
  const left = plan ? Math.max(0, plan.charged - plan.refunded) : 0;
  const canRefund = plan && plan.kind === "card" ? Math.min(left, (plan.unspent || 0) + applied) : 0;
  const short = Math.max(0, Math.round((left - canRefund) * 100) / 100);
  return (
    <div className="history-backdrop" onClick={onClose}>
      <div className="history-modal cancel-choice" role="dialog" aria-label="Cancel order" onClick={(e) => e.stopPropagation()}>
        <button className="history-close" onClick={onClose} aria-label="Close">×</button>
        <div className="history-header">
          <div className="history-kicker">Cancel order · {ref}</div>
          <h2 className="history-name">What happens to {first}&apos;s card payment?</h2>
          <div className="history-email">
            Paid {money(plan?.charged || order.paidByCard?.amount || 0)} by card through gift card {code}; {money(applied)} of it paid this order.
          </div>
        </div>
        <div className="history-body">
          {!loaded ? (
            <div className="history-empty">Checking the gift card…</div>
          ) : (
            <div className="cancel-choice-options">
              <button type="button" className="cancel-choice-opt" onClick={() => onPick("credit")}>
                <strong><Glyph name="gift" /> Keep it on their gift card</strong>
                <span>{money(applied)} goes back on gift card {code} in {first}&apos;s account, to spend next time. No money moves.</span>
              </button>
              <button type="button" className="cancel-choice-opt" disabled={!(canRefund > 0)} onClick={() => onPick("refund")}>
                <strong><Glyph name="refresh" /> Refund to their card</strong>
                <span>
                  {canRefund > 0 ? (
                    <>{money(canRefund)} goes back to the card they paid with, through Stripe, and the gift card is voided. {first} gets an email. This can&apos;t be undone.{short > 0 ? ` ${money(short)} of the card was already spent on other orders, so only ${money(canRefund)} can be refunded.` : ""}</>
                  ) : (
                    <>{plan?.why || "Nothing on the card can be refunded."}</>
                  )}
                </span>
              </button>
              <button type="button" className="ap-linkbtn" onClick={onClose}>Don&apos;t cancel</button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
