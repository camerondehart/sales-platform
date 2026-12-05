"use client";

import { useEffect, useRef, useState } from "react";
import { brand } from "@/lib/brand";
import PayMarks from "@/app/components/PayMarks";
import GiftCardArt, { GiftCardIdle, GiftCardPainting } from "@/app/components/GiftCardArt";
import { addDays, pacificDay } from "@/lib/periods";
import { DESIGN_LINE_MAX, DESIGN_PROMPT_MAX, type GiftDesign } from "@/lib/giftDesign";
import {
  GIFT_AMOUNTS,
  GIFT_MAX,
  GIFT_MIN,
  GIFT_NOTE_MAX,
  GIFT_OCCASIONS,
  GIFT_SCHEDULE_MAX_DAYS,
  GIFT_SEND_DEFAULT_TIME,
  GIFT_SEND_TIMES,
  giftBonusFor,
  giftMoney,
  giftSendLabel,
  validSendAt,
  type GiftBonusRule,
  type GiftOccasion,
} from "@/lib/giftCardRules";

/** The painting animation always plays at least this long, so a quick design doesn't flash. */
const MIN_PAINT_MS = 1600;

/**
 * `guest`: a public visitor (not a signed-in member) buying from the public shop
 * They add their own name + email; no bonus, no custom designs.
 */
export default function GiftCardsClient({ userName, bonus, designer = false, guest = false, cardPay = false }: { userName: string; bonus: GiftBonusRule; designer?: boolean; guest?: boolean; /** Buy now by card / Apple Pay (card_payments switch). */ cardPay?: boolean }) {
  const [occasion, setOccasion] = useState<GiftOccasion>("holidays");
  const [preset, setPreset] = useState<number | null>(50);
  const [custom, setCustom] = useState("");
  const [toName, setToName] = useState("");
  const [toEmail, setToEmail] = useState("");
  const [fromName, setFromName] = useState(userName.split(" ")[0] || userName);
  const [note, setNote] = useState("");
  const [buyerEmail, setBuyerEmail] = useState("");
  // Scheduled send: blank = sent as soon as payment is confirmed.
  const [later, setLater] = useState(false);
  const [sendDate, setSendDate] = useState("");
  const [sendTime, setSendTime] = useState(GIFT_SEND_DEFAULT_TIME);
  const [busy, setBusy] = useState(false);
  /** Which button sent the form: Buy now by card goes straight to Stripe after saving the order. */
  const [viaCard, setViaCard] = useState(false);
  const [error, setError] = useState("");
  // "Other": the buyer describes it, the Concierge designs it.
  const [idea, setIdea] = useState("");
  const [words, setWords] = useState("");
  const [design, setDesign] = useState<GiftDesign | null>(null);
  const [painting, setPainting] = useState(false);
  const [paintStep, setPaintStep] = useState(0);
  const [paintKey, setPaintKey] = useState(0);
  const [designError, setDesignError] = useState("");
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  useEffect(() => () => { if (timer.current) clearInterval(timer.current); }, []);
  const isCustom = occasion === "custom";
  // Their own words go on the card straight away, no new design needed.
  const shown = design ? { ...design, line: words.trim() || design.line } : null;

  async function makeDesign() {
    if (idea.trim().length < 3) {
      setDesignError("Tell us a little about the occasion first.");
      return;
    }
    setDesignError("");
    setPainting(true);
    setPaintStep(0);
    if (timer.current) clearInterval(timer.current);
    timer.current = setInterval(() => setPaintStep((n) => n + 1), 1100);
    const started = Date.now();
    try {
      const res = await fetch("/api/gift-cards", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "design", prompt: idea, line: words }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.design) throw new Error(d.error || "We couldn't paint that one. Please try again.");
      const wait = MIN_PAINT_MS - (Date.now() - started);
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      setDesign(d.design);
      if (!words.trim() && d.design.line && d.design.line !== "A gift for you") setWords(d.design.line);
      setPaintKey((k) => k + 1);
    } catch (err) {
      setDesignError(err instanceof Error ? err.message : "Network error. Please try again.");
    }
    if (timer.current) clearInterval(timer.current);
    setPainting(false);
  }

  const [done, setDone] = useState<null | { ref: string; total: number; bonus: number; emailed: boolean; payLink: string; sendAt?: number }>(null);
  const today = pacificDay();
  const sendLocal = later && sendDate ? `${sendDate}T${sendTime}` : "";
  const sendCheck = sendLocal ? validSendAt(sendLocal) : null;

  const customNum = custom.trim() ? Number(custom) : NaN;
  const amount = preset ?? (Number.isInteger(customNum) ? customNum : 0);
  const amountOk = amount >= GIFT_MIN && amount <= GIFT_MAX && Number.isInteger(amount);
  const extra = amountOk ? giftBonusFor(amount, bonus) : 0;
  const promo = bonus.enabled && bonus.per > 0 && bonus.step > 0;

  async function buy(e: React.FormEvent) {
    e.preventDefault();
    if (!amountOk) {
      setError(`Choose an amount from ${giftMoney(GIFT_MIN)} to ${giftMoney(GIFT_MAX)}.`);
      return;
    }
    if (isCustom && !shown) {
      setError("Design your card first: describe it and press Design my card.");
      return;
    }
    if (later && !sendCheck) {
      setError("Pick the date to send the card, or untick Send it later.");
      return;
    }
    if (sendCheck && !sendCheck.ok) {
      setError(sendCheck.error);
      return;
    }
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/gift-cards", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "buy", amount, occasion, toName, toEmail, fromName, note, ...(guest ? { buyerEmail } : {}), ...(isCustom && shown ? { design: shown } : {}), ...(sendLocal ? { sendAt: sendLocal } : {}) }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || "Something went wrong. Please try again.");
      // Buy now by card / Apple Pay: straight to Stripe's payment page; the card is sent once Stripe confirms.
      const token = typeof d.payLink === "string" ? d.payLink.split("/pay/")[1] : "";
      if (viaCard && token) {
        const r = await fetch("/api/pay/card", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token }) });
        const c = await r.json().catch(() => ({}));
        if (r.ok && c.url) {
          window.location.href = c.url;
          return;
        }
      }
      setDone({ ref: d.ref, total: d.total, bonus: d.bonus || 0, emailed: !!d.emailed, payLink: d.payLink, sendAt: typeof d.sendAt === "number" ? d.sendAt : undefined });
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Network error. Please try again.");
    }
    setBusy(false);
  }

  const shopHref = guest ? "/retail" : "/gallery";
  return (
    <div className="shell">
      <header className="masthead gallery-masthead">
        <a className="masthead-brand" href={shopHref} aria-label={guest ? "Back to the shop" : `${brand.members} home`}>
          <div className="logo-mark floaty" aria-hidden="true">
            <span></span><span></span><span></span><span></span>
          </div>
          <h1 className="masthead-title">{brand.members}</h1>
        </a>
        <div className="masthead-meta">
          <nav className="masthead-nav" aria-label="Other pages">
            <a href={shopHref} className="nav-pill"><em>← Back to the shop</em></a>
          </nav>
        </div>
      </header>

      <main className="gift-page">
        <div className="gift-hero">
          <div className="gift-kicker">Gift cards</div>
          <h1>{`Give a little ${brand.shortName}`}</h1>
          <p>Pick an occasion, add a note, and we&apos;ll send a card they can spend in {brand.members}.</p>
          {promo && (
            <div className="gift-promo">🎁 Get {giftMoney(bonus.per)} for yourself with every {giftMoney(bonus.step)} you give{(bonus.max || 0) > 0 ? ` (up to ${giftMoney(bonus.max!)})` : ""}</div>
          )}
        </div>

        <div className="gift-grid">
          <div className="gift-preview">
            {isCustom && painting ? (
              <GiftCardPainting step={paintStep} />
            ) : isCustom && !shown ? (
              <GiftCardIdle />
            ) : (
              <GiftCardArt key={isCustom ? `custom-${paintKey}` : occasion} occasion={occasion} design={isCustom ? shown : undefined} paintIn={isCustom} amount={amountOk ? amount : preset ?? 50} toName={toName.trim() || "someone special"} fromName={fromName.trim() || undefined} reveal={!isCustom} />
            )}
            {note.trim() && (
              <div className="gift-preview-note">
                “{note.trim()}”
                <small>— {fromName.trim() || userName || "you"}</small>
              </div>
            )}
          </div>

          {done ? (
            <div className="gift-form gift-done">
              <h2>Almost there 🌿</h2>
              <p>
                Your {giftMoney(done.total)} card for {toName.trim()} is saved (Ref {done.ref}).{" "}
                {guest
                  ? done.emailed ? "We've emailed you how to pay." : "We'll email you how to pay shortly."
                  : done.emailed ? "We've emailed you how to pay with Venmo or Zelle." : "We'll email you how to pay with Venmo or Zelle shortly."}
              </p>
              <p>
                {done.sendAt ? (
                  <>
                    The card goes to {toName.trim()} by email and into their account on <strong>{giftSendLabel(done.sendAt)}</strong> ({brand.timezoneLabel}), once we&apos;ve confirmed your payment
                    {done.bonus > 0 ? `. Your ${giftMoney(done.bonus)} bonus credit lands in your account as soon as you've paid` : ""}.
                  </>
                ) : (
                  <>
                    As soon as we&apos;ve confirmed your payment, the card goes to {toName.trim()} by email and into their account
                    {done.bonus > 0 ? `, and your ${giftMoney(done.bonus)} bonus credit lands in yours` : ""}.
                  </>
                )}
              </p>
              <div style={{ display: "flex", gap: "0.6rem", justifyContent: "center", flexWrap: "wrap", marginTop: "1.2rem" }}>
                <a className="gift-btn" href={done.payLink}>Pay now</a>
                <button type="button" className="gift-btn" style={{ background: "var(--ink-soft)" }} onClick={() => { setDone(null); setToName(""); setToEmail(""); setNote(""); setLater(false); setSendDate(""); }}>
                  Send another
                </button>
              </div>
            </div>
          ) : (
            <form className="gift-form" onSubmit={buy}>
              <div className="field">
                <label>Occasion</label>
                <div className={`gift-occasions${designer ? " has-other" : ""}`}>
                  {GIFT_OCCASIONS.map((o) => (
                    <button type="button" key={o.key} className={`gift-occasion${occasion === o.key ? " active" : ""}`} onClick={() => setOccasion(o.key)} aria-pressed={occasion === o.key}>
                      <GiftCardArt occasion={o.key} amount={amountOk ? amount : 50} size="small" tilt={false} />
                      <span>{o.label}</span>
                    </button>
                  ))}
                  {designer && (
                    <button type="button" className={`gift-occasion${isCustom ? " active" : ""}`} onClick={() => setOccasion("custom")} aria-pressed={isCustom}>
                      {design ? (
                        <GiftCardArt occasion="custom" design={shown} amount={amountOk ? amount : 50} size="small" tilt={false} />
                      ) : (
                        <div className="gc-stage">
                          <div className="gc-card gc-small gc-other-tile" aria-hidden="true">
                            <div className="gc-face"><div className="gc-line">✨</div></div>
                          </div>
                        </div>
                      )}
                      <span>Other</span>
                    </button>
                  )}
                </div>
              </div>

              {isCustom && (
                <div className="field gift-design">
                  <label htmlFor="gift-idea">Describe the occasion</label>
                  <textarea id="gift-idea" rows={3} value={idea} maxLength={DESIGN_PROMPT_MAX} onChange={(e) => setIdea(e.target.value.slice(0, DESIGN_PROMPT_MAX))} placeholder="Dad's retirement: he loves fishing and dominoes. Put a little boat and a happy fish on it." />
                  <div className="gift-design-hint" style={{ marginTop: "-0.2rem" }}>What it&apos;s for, and anything you&apos;d like on the card.</div>
                  <label htmlFor="gift-words" style={{ marginBottom: 0 }}>Words on the card (optional)</label>
                  <input id="gift-words" type="text" value={words} maxLength={DESIGN_LINE_MAX} onChange={(e) => setWords(e.target.value.slice(0, DESIGN_LINE_MAX))} placeholder="Happy trails, Sam" />
                  <div className="gift-design-row">
                    <button type="button" className="gift-design-btn" onClick={makeDesign} disabled={painting}>
                      {painting ? "Painting…" : design ? "✨ Try another design" : "✨ Design my card"}
                    </button>
                    <span className="gift-design-hint">{design ? "Love it? Carry on below." : `Up to ${DESIGN_LINE_MAX} letters on the front. Leave it blank and we'll write something.`}</span>
                  </div>
                  {designError && <div className="gift-error">{designError}</div>}
                </div>
              )}

              <div className="field">
                <label>Amount</label>
                <div className="gift-amounts">
                  {GIFT_AMOUNTS.map((a) => {
                    const b = giftBonusFor(a, bonus);
                    return (
                      <button type="button" key={a} className={`gift-amount${preset === a ? " active" : ""}`} onClick={() => { setPreset(a); setCustom(""); }} aria-pressed={preset === a}>
                        {giftMoney(a)}
                        {b > 0 && <small>+{giftMoney(b)} for you</small>}
                      </button>
                    );
                  })}
                </div>
                <label className="gift-custom" style={{ textTransform: "none", letterSpacing: 0, fontWeight: 400 }}>
                  Or another amount: $
                  <input type="number" inputMode="numeric" min={GIFT_MIN} max={GIFT_MAX} step={1} value={custom} placeholder="75" onChange={(e) => { setCustom(e.target.value); setPreset(null); }} />
                </label>
              </div>

              <div className="field">
                <label>Who it&apos;s for</label>
                <div className="gift-two">
                  <input type="text" placeholder="Their name" value={toName} onChange={(e) => setToName(e.target.value)} maxLength={60} required />
                  <input type="email" placeholder="Their email" value={toEmail} onChange={(e) => setToEmail(e.target.value)} maxLength={200} required />
                </div>
              </div>

              <div className="field">
                <label>From</label>
                {guest ? (
                  <div className="gift-two">
                    <input type="text" value={fromName} onChange={(e) => setFromName(e.target.value)} maxLength={60} placeholder="Your name" required />
                    <input type="email" value={buyerEmail} onChange={(e) => setBuyerEmail(e.target.value)} maxLength={200} placeholder="Your email (for the receipt)" required />
                  </div>
                ) : (
                  <input type="text" value={fromName} onChange={(e) => setFromName(e.target.value)} maxLength={60} placeholder="Your name" />
                )}
              </div>

              <div className="field">
                <label>A little note (optional)</label>
                <textarea rows={3} value={note} onChange={(e) => setNote(e.target.value.slice(0, GIFT_NOTE_MAX))} placeholder="Happy birthday! Treat yourself to something lovely." />
                <div className="gift-count">{note.length}/{GIFT_NOTE_MAX}</div>
              </div>

              <div className="field gift-when">
                <label>When to send it</label>
                <div className="gift-when-pick" role="radiogroup" aria-label="When to send it">
                  <button type="button" role="radio" aria-checked={!later} className={`gift-amount${!later ? " active" : ""}`} onClick={() => setLater(false)}>As soon as it&apos;s paid</button>
                  <button type="button" role="radio" aria-checked={later} className={`gift-amount${later ? " active" : ""}`} onClick={() => { setLater(true); if (!sendDate) setSendDate(addDays(today, 1)); }}>Pick a date</button>
                </div>
                {later && (
                  <div className="gift-when-row">
                    <input type="date" aria-label="Send date" value={sendDate} min={today} max={addDays(today, GIFT_SCHEDULE_MAX_DAYS)} onChange={(e) => setSendDate(e.target.value)} required />
                    <select aria-label="Send time" value={sendTime} onChange={(e) => setSendTime(e.target.value)}>
                      {GIFT_SEND_TIMES.map((t) => {
                        const h = Number(t.slice(0, 2));
                        return <option key={t} value={t}>{`${h % 12 || 12}:00 ${h < 12 ? "AM" : "PM"}`}</option>;
                      })}
                    </select>
                  </div>
                )}
                {later && sendCheck && (
                  <div className={sendCheck.ok ? "gift-design-hint" : "gift-error"}>
                    {sendCheck.ok ? `We'll email it to ${toName.trim() || "them"} on ${giftSendLabel(sendCheck.at)}, ${brand.timezoneLabel} time.` : sendCheck.error}
                  </div>
                )}
              </div>

              <div className="gift-summary">
                <div className="pay-item"><span>Gift card</span><span>{amountOk ? giftMoney(amount) : "—"}</span></div>
                {extra > 0 && <div className="pay-item gift-bonus-line"><span>Your bonus credit</span><span>+{giftMoney(extra)}</span></div>}
                <div className="pay-item pay-total"><span>You pay</span><span>{amountOk ? giftMoney(amount) : "—"}</span></div>
              </div>

              {cardPay && (
                <button type="submit" className="buy-alt gift-buy-card" onClick={() => setViaCard(true)} disabled={busy || !amountOk || (isCustom && (!shown || painting))}>
                  {busy && viaCard ? (
                    "Opening secure checkout…"
                  ) : (
                    <>
                      <span className="card-buy-main">Buy now · {amountOk ? giftMoney(amount) : ""}</span>
                      <PayMarks />
                    </>
                  )}
                </button>
              )}
              {cardPay && <div className="pay-or">or</div>}
              <button type="submit" className="submit" onClick={() => setViaCard(false)} disabled={busy || !amountOk || (isCustom && (!shown || painting))}>
                {busy && !viaCard ? "Saving…" : cardPay ? "Pay by Venmo or Zelle" : `Continue to payment · ${amountOk ? giftMoney(amount) : ""}`}
              </button>
              {error && <div className="gift-error">{error}</div>}
              <p className="gift-small-print">
                {cardPay ? "Pay now by card or Apple Pay, or by Venmo or Zelle like any order." : guest ? "You'll get a link to pay, like any order." : "You'll pay by Venmo or Zelle, like any order."} The card is sent once we&apos;ve confirmed your payment{later ? " (on the date you picked, or right after if payment comes later)" : ""}
                {extra > 0 ? ", and your bonus credit is added to your account at the same time" : ""}. Gift cards never expire and are spent in {brand.members}&apos;s members&apos; shop
                {guest ? "; the card's page lets them sign in or request membership." : "."}
              </p>
            </form>
          )}
        </div>
      </main>
    </div>
  );
}
