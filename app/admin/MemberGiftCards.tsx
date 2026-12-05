"use client";

import { useEffect, useState } from "react";
import { giftMoney, occasionLabel } from "@/lib/giftCardRules";
import { brand } from "@/lib/brand";

// Member History → Gift cards & credit ("edit gift card
// balances on members manually option"). The same Edit balance as Settings →
// Gift cards (lib/giftCards.ts adjustBalance, Activity log giftcard.balance),
// from the member's own options: set a new balance, or add / take off an
// amount, with a reason and a confirm step. Never below $0. Only active cards
// can change; void cards (and what's frozen on them) are shown, not edited.
// A member with no account credit yet can be given some (staffAddCredit).

type Entry = { at: number; amount: number; note: string; ref?: string };
type Card = {
  id: string;
  code: string;
  kind: "gift" | "bonus" | "credit";
  amount: number;
  balance: number;
  occasion: string;
  fromName: string;
  state: "awaiting" | "active" | "void";
  ref: string;
  createdAt: number;
  deliveredAt?: number;
  redeemedAt?: number;
  frozen?: number;
  voidReason?: string;
  entries: Entry[];
};
type Mode = "set" | "add" | "sub";
type Edit = { id: string; mode: Mode; value: string; reason: string; confirm: boolean; busy: boolean; error: string };

const NEW_CREDIT = "new-credit";
const day = (ms?: number) => (ms ? new Date(ms).toLocaleDateString("en-US", { timeZone: brand.timezone, month: "short", day: "numeric", year: "numeric" }) : "");
const c2 = (n: number) => Math.round(n * 100) / 100;

export default function MemberGiftCards({ member }: { member: { id: string; name: string } }) {
  const [cards, setCards] = useState<Card[] | null>(null);
  const [credit, setCredit] = useState<Card | null>(null);
  const [switchOn, setSwitchOn] = useState(true);
  const [edit, setEdit] = useState<Edit | null>(null);
  const [done, setDone] = useState("");

  function load() {
    fetch(`/api/admin/gift-cards?member=${encodeURIComponent(member.id)}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!d) return setCards([]);
        setCards(d.cards || []);
        setCredit(d.credit || null);
        setSwitchOn(!!d.switchOn);
      })
      .catch(() => setCards([]));
  }
  useEffect(load, [member.id]);

  if (!cards) return null;

  const open = (id: string, mode: Mode = id === NEW_CREDIT ? "add" : "set") => {
    setDone("");
    setEdit(edit?.id === id ? null : { id, mode, value: "", reason: "", confirm: false, busy: false, error: "" });
  };

  // What the balance would become, or an error to show.
  function plan(e: Edit, current: number): { to: number } | { error: string } {
    const v = Number(e.value);
    if (e.value.trim() === "" || !Number.isFinite(v) || v < 0) return { error: e.mode === "set" ? "Enter a balance of $0 or more." : "Enter an amount above $0." };
    if (e.mode !== "set" && v === 0) return { error: "Enter an amount above $0." };
    const to = c2(e.mode === "set" ? v : e.mode === "add" ? current + v : current - v);
    if (to < 0) return { error: `That would go below $0. The most you can take off is ${giftMoney(current)}.` };
    if (to === c2(current)) return { error: `It's already ${giftMoney(current)}.` };
    return { to };
  }

  async function save(e: Edit, label: string, current: number) {
    const p = plan(e, current);
    if ("error" in p) return setEdit({ ...e, confirm: false, error: p.error });
    setEdit({ ...e, busy: true, error: "" });
    const v = c2(Number(e.value));
    const body =
      e.id === NEW_CREDIT
        ? { action: "credit", memberId: member.id, amount: v, reason: e.reason }
        : e.mode === "set"
          ? { action: "balance", id: e.id, balance: v, reason: e.reason }
          : { action: "balance", id: e.id, by: e.mode === "add" ? v : -v, reason: e.reason };
    const r = await fetch("/api/admin/gift-cards", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) return setEdit({ ...e, busy: false, confirm: false, error: d.error || "Couldn't change it." });
    setEdit(null);
    setDone(`${label} is now ${giftMoney(d.balance)}. Saved in the Activity log.`);
    load();
  }

  function form(id: string, label: string, current: number) {
    if (edit?.id !== id) return null;
    const e = edit;
    const p = plan(e, current);
    const isNew = id === NEW_CREDIT;
    return (
      <div className="mgc-edit">
        {!e.confirm ? (
          <>
            {!isNew && (
              <div className="mgc-modes" role="radiogroup" aria-label="How to change it">
                {(["set", "add", "sub"] as Mode[]).map((m) => (
                  <button key={m} type="button" role="radio" aria-checked={e.mode === m} className={e.mode === m ? "on" : ""} onClick={() => setEdit({ ...e, mode: m, error: "" })}>
                    {m === "set" ? "Set to" : m === "add" ? "Add" : "Take off"}
                  </button>
                ))}
              </div>
            )}
            <label className="mgc-amount">
              {isNew ? "Credit to give" : e.mode === "set" ? "New balance" : e.mode === "add" ? "Amount to add" : "Amount to take off"} $
              <input type="number" min="0" step="0.01" inputMode="decimal" value={e.value} autoFocus onChange={(ev) => setEdit({ ...e, value: ev.target.value, error: "" })} aria-label="Amount" />
            </label>
            <input type="text" className="mgc-reason" placeholder="Reason (optional, saved with the change)" maxLength={200} value={e.reason} onChange={(ev) => setEdit({ ...e, reason: ev.target.value })} aria-label="Reason" />
            <div className="mgc-hint">
              Now {giftMoney(current)}
              {"to" in p ? ` → ${giftMoney(p.to)}` : ""}. Never below $0.
            </div>
            <div className="mgc-btns">
              <button type="button" className="submit" onClick={() => ("error" in p ? setEdit({ ...e, error: p.error }) : setEdit({ ...e, confirm: true, error: "" }))}>Review</button>
              <button type="button" className="gcp-edit-cancel" onClick={() => setEdit(null)}>Cancel</button>
            </div>
          </>
        ) : (
          <>
            <div className="mgc-confirm">
              Change <strong>{label}</strong> from <strong>{giftMoney(current)}</strong> to <strong>{"to" in p ? giftMoney(p.to) : "?"}</strong>
              {"to" in p ? ` (${p.to > current ? "adds" : "takes off"} ${giftMoney(Math.abs(c2(p.to - current)))})` : ""}?
              {e.reason.trim() ? <> Reason: &ldquo;{e.reason.trim()}&rdquo;.</> : " No reason given."} {member.name} sees the new balance in their account straight away.
            </div>
            <div className="mgc-btns">
              <button type="button" className="submit" disabled={e.busy} onClick={() => save(e, label, current)}>{e.busy ? "Saving…" : "Confirm change"}</button>
              <button type="button" className="gcp-edit-cancel" disabled={e.busy} onClick={() => setEdit({ ...e, confirm: false })}>Back</button>
            </div>
          </>
        )}
        {e.error && <div className="gcp-edit-error" role="alert">{e.error}</div>}
      </div>
    );
  }

  const staffLines = (c: Card) => c.entries.filter((x) => x.ref === "staff" || x.note.startsWith("Changed by staff"));
  const active = cards.filter((c) => c.state === "active");
  const total = c2(active.reduce((n, c) => n + c.balance, 0) + (credit?.balance || 0));

  return (
    <div className="mgc">
      <div className="history-count" style={{ marginBottom: "0.75rem" }}>
        Gift cards &amp; credit · {giftMoney(total)} to spend
      </div>
      {!switchOn && <div className="mgc-note">The Gift cards switch is off here, so members can&apos;t see or spend this right now.</div>}
      <div className="history-list" style={{ marginBottom: "0.75rem" }}>
        {/* Account credit */}
        <div className="history-item mgc-row">
          <div className="mgc-main">
            <div className="history-product">
              Account credit · <strong>{giftMoney(credit?.balance || 0)}</strong>
            </div>
            <div className="history-date">{credit ? `Since ${day(credit.createdAt)}` : "None yet"}</div>
          </div>
          <button type="button" className="gcp-edit-btn" onClick={() => (credit ? open(credit.id) : open(NEW_CREDIT))}>
            {credit ? "Edit balance" : "Add credit…"}
          </button>
          {credit ? form(credit.id, "Account credit", credit.balance) : form(NEW_CREDIT, "Account credit", 0)}
          {credit && credit.entries.length > 0 && (
            <details className="gcp-sub gcp-history">
              <summary>History ({credit.entries.length})</summary>
              {credit.entries.slice().reverse().map((x, i) => (
                <div key={i}>{day(x.at)}: {x.amount > 0 ? "+" : "−"}{giftMoney(Math.abs(x.amount))} · {x.note}</div>
              ))}
            </details>
          )}
        </div>

        {cards.map((c) => (
          <div key={c.id} className={`history-item mgc-row${c.state === "void" ? " mgc-void" : ""}`}>
            <div className="mgc-main">
              <div className="history-product">
                <code>{c.code}</code> · {c.state === "active" ? <strong>{giftMoney(c.balance)}</strong> : "Void"}
                {c.state === "active" ? ` left of ${giftMoney(c.amount)}` : ""}
              </div>
              <div className="history-date">
                {c.kind === "bonus" ? "Bonus credit" : `${occasionLabel(c.occasion)} card from ${c.fromName}`} · Order {c.ref} · {day(c.deliveredAt || c.createdAt)}
                {c.redeemedAt ? ` · moved to account credit ${day(c.redeemedAt)}` : ""}
                {c.state === "void" && c.frozen ? ` · ${giftMoney(c.frozen)} frozen (back if its order is restored)` : ""}
                {c.state === "void" && c.voidReason === "refunded" ? " · refunded to their card" : ""}
              </div>
            </div>
            {c.state === "active" && (
              <button type="button" className="gcp-edit-btn" onClick={() => open(c.id)}>Edit balance</button>
            )}
            {form(c.id, c.code, c.balance)}
            {staffLines(c).length > 0 && (
              <div className="gcp-sub gcp-history">
                {staffLines(c).map((x, i) => (
                  <div key={i}>{day(x.at)}: {x.amount > 0 ? "+" : "−"}{giftMoney(Math.abs(x.amount))} · {x.note}</div>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
      {done && <div className="mgc-done" role="status">{done}</div>}
    </div>
  );
}
