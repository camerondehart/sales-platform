// Gift cards.
//
// A member buys a card for someone: it is saved here as "awaiting" next to a
// normal order (pay link, Venmo/Zelle matching, reminders all work as usual).
// The card goes to the recipient only once payment is CONFIRMED: a verified
// Venmo/Zelle payment confirmed or linked to the order, or staff setting the
// order to Paid or Completed. A customer's own "I've paid" tap doesn't count.
// On delivery the buyer also gets their bonus credit (e.g. $5 per $50).
//
// Balances live here, in one safe store (lib/versionedStore.ts), never on
// the member record. A card belongs to the member who holds it (`ownerId`),
// or until then to whoever signs in with the recipient's email, or claims it
// with its code. Spending writes a negative entry under the order's hold key;
// cancelling that order puts it back.
//
// Account credit (switch account_credit): a member can press
// "Redeem to my account" on a card. Its balance moves onto their one account
// credit record (kind "credit", in this same store, so checkout spends it,
// cancelling puts it back, and staff can edit it like any card). Each move is
// a "redeem" entry on the card and a "redeem:<card id>" entry on the credit.

import { brand } from "./brand";
import path from "path";
import crypto from "crypto";
import { VersionedStore } from "./versionedStore";
import { giftMoney, type GiftOccasion } from "./giftCardRules";
import type { GiftDesign } from "./giftDesign";

export type GiftCardEntry = {
  at: number;
  /** Negative = spent, positive = put back. */
  amount: number;
  /** The order's hold key (spent / put back), "issue", "staff" (balance changed in admin), "redeem" / "redeem:<card id>" / "unredeem:<card id>" (account credit). */
  ref: string;
  orderId?: string;
  note: string;
};

export type GiftCard = {
  id: string;
  /** What people type to claim it, e.g. GIFT-7KQM-2XWD. */
  code: string;
  /** Secret for the public card page /gift/<token>. */
  token: string;
  /** "credit" = the member's account credit (one per member; never has a page, email or code of its own to share). */
  kind: "gift" | "bonus" | "credit";
  amount: number;
  balance: number;
  occasion: GiftOccasion;
  toName: string;
  toEmail: string;
  fromName: string;
  fromEmail: string;
  fromUserId: string;
  /** The buyer's own account name (the bonus card is made out to them). */
  buyerName?: string;
  note?: string;
  /** Occasion "custom": the design the buyer made with the Concierge (lib/giftDesign.ts, always cleaned before saving). */
  design?: GiftDesign;
  /** The order that pays for it (for a bonus, the gift card order that earned it). */
  orderId: string;
  /** The buyer's bonus, worked out when the card was bought (gift cards only). */
  bonus?: number;
  /** Bonus cards: the gift card that earned it (one bonus per gift card). */
  bonusOf?: string;
  state: "awaiting" | "active" | "void";
  /** The member holding it. Unset until the recipient signs in with that email or claims it. */
  ownerId?: string;
  createdAt: number;
  deliveredAt?: number;
  /** Delivery email sent to the recipient. */
  emailedAt?: number;
  voidedAt?: number;
  /** "refunded" = its money went back to the buyer's card through Stripe (lib/refunds.ts). */
  voidReason?: "cancelled" | "staff" | "refunded";
  /** What was left when its order was cancelled after part of it was spent (put back if the order is restored). */
  frozen?: number;
  /** "Redeem to my account": when this card's balance was moved to the holder's account credit. */
  redeemedAt?: number;
  /** Bought by card to pay a member order (lib/cardGift.ts): the Stripe Checkout session, one card per session. */
  cardSession?: string;
  /**
   * Scheduled send: when the recipient's email goes out (gift
   * cards only). A paid card waits as "awaiting" with `paidAt` set until then,
   * hidden from the recipient; the 15-minute cron releases it.
   */
  sendAt?: number;
  /** Payment confirmed while the card waits for `sendAt`. */
  paidAt?: number;
  entries: GiftCardEntry[];
};

const store = new VersionedStore<GiftCard>({
  name: "gift-cards",
  legacyKey: "gift-cards.json",
  localFile: path.join(process.cwd(), "data", "gift-cards.json"),
  keep: 12,
  reconcileLegacy: false,
  // A save must never lose a card.
  guard: (before, after) => {
    const ids = new Set(after.map((c) => c.id));
    const lost = before.filter((c) => !ids.has(c.id));
    return lost.length ? `Refusing to drop ${lost.length} gift card(s).` : null;
  },
});

const CODE_CHARS = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
function newCode(taken: Set<string>): string {
  for (;;) {
    const bytes = crypto.randomBytes(8);
    const chars = Array.from(bytes, (b) => CODE_CHARS[b % CODE_CHARS.length]).join("");
    const code = `GIFT-${chars.slice(0, 4)}-${chars.slice(4)}`;
    if (!taken.has(code)) return code;
  }
}

export function normCode(s: string): string {
  const raw = String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  const body = raw.startsWith("GIFT") ? raw.slice(4) : raw;
  return body.length === 8 ? `GIFT-${body.slice(0, 4)}-${body.slice(4)}` : "";
}

const lower = (s: string) => String(s || "").trim().toLowerCase();
const cents = (n: number) => Math.round(n * 100) / 100;

export async function allGiftCards(): Promise<GiftCard[]> {
  return (await store.read()).data;
}

export async function giftCardByToken(token: string): Promise<GiftCard | null> {
  if (!token || token.length < 20) return null;
  return (await allGiftCards()).find((c) => c.token === token) || null;
}

export async function giftCardsForOrder(orderId: string): Promise<GiftCard[]> {
  return (await allGiftCards()).filter((c) => c.orderId === orderId);
}

/** Does this card belong to this member (held, or waiting for their email)? */
export function belongsTo(c: GiftCard, user: { id: string; email: string }): boolean {
  return c.ownerId ? c.ownerId === user.id : lower(c.toEmail) === lower(user.email);
}

/** A paid card still waiting for its scheduled send time (hidden from the recipient until then). */
export function isScheduled(c: GiftCard): boolean {
  return c.kind === "gift" && c.state === "awaiting" && !!c.paidAt;
}
/** A gift card whose send time hasn't come yet, so it must wait. */
const mustWait = (c: GiftCard, now: number) => c.kind === "gift" && !c.deliveredAt && (c.sendAt || 0) > now;

/** A member's active account credit record, if they have one. */
const creditOf = (cards: GiftCard[], userId: string) => cards.find((c) => c.kind === "credit" && c.state === "active" && c.ownerId === userId);

/** What a member sees of their account credit: the balance and its history, newest first. */
export type AccountCredit = { balance: number; entries: Array<{ at: number; amount: number; note: string }> };

/**
 * A member's cards (active, plus void ones they already held), their account
 * credit, and the spendable balance (cards + credit).
 */
export async function giftWallet(user: { id: string; email: string }): Promise<{ cards: GiftCard[]; balance: number; credit: AccountCredit }> {
  const all = await allGiftCards();
  const mine = all.filter((c) => c.state !== "awaiting" && belongsTo(c, user) && (c.state === "active" || c.ownerId === user.id));
  const cards = mine.filter((c) => c.kind !== "credit").sort((a, b) => (b.deliveredAt || b.createdAt) - (a.deliveredAt || a.createdAt));
  const balance = cents(mine.filter((c) => c.state === "active").reduce((n, c) => n + c.balance, 0));
  const cr = creditOf(all, user.id);
  const credit: AccountCredit = {
    balance: cr ? cents(cr.balance) : 0,
    entries: cr ? cr.entries.slice().reverse().slice(0, 30).map((e) => ({ at: e.at, amount: e.amount, note: e.note })) : [],
  };
  return { cards, balance, credit };
}

/**
 * "Redeem to my account": move what's left on a card onto
 * the member's account credit. The card must be active with a balance, and
 * either theirs already or not in anyone's account yet (same rule as adding
 * it by code). All in one save, so nothing is lost or counted twice.
 */
export async function redeemToCredit(
  user: { id: string; email: string; name?: string },
  pick: { id?: string; token?: string }
): Promise<{ ok: true; amount: number; credit: number; card: GiftCard } | { ok: false; error: string }> {
  type R = { ok: true; amount: number; credit: number; card: GiftCard } | { ok: false; error: string };
  return store.mutate<R>((cards) => {
    const i = cards.findIndex((c) => c.kind !== "credit" && ((pick.id && c.id === pick.id) || (pick.token && pick.token.length >= 20 && c.token === pick.token)));
    const c = cards[i];
    if (!c || c.state === "awaiting") return { data: null, result: { ok: false, error: "We couldn't find that gift card." } };
    if (c.state === "void") return { data: null, result: { ok: false, error: "That gift card is no longer active." } };
    if (c.ownerId && c.ownerId !== user.id) return { data: null, result: { ok: false, error: "That gift card is already in someone else's account." } };
    // Through the wallet (by id) it must already be theirs; the card page (token) works like adding the code.
    if (pick.id && !pick.token && !belongsTo(c, user)) return { data: null, result: { ok: false, error: "We couldn't find that gift card." } };
    const amt = cents(c.balance);
    if (!(amt > 0)) return { data: null, result: { ok: false, error: c.redeemedAt ? "This card is already in your account credit." : "There's nothing left on this card." } };
    const now = Date.now();
    const out = cards.slice();
    out[i] = { ...c, ownerId: user.id, balance: 0, redeemedAt: now, entries: [...c.entries, { at: now, amount: -amt, ref: "redeem", note: "Moved to account credit" }] };
    const entry: GiftCardEntry = { at: now, amount: amt, ref: `redeem:${c.id}`, orderId: c.orderId, note: `Redeemed ${c.kind === "bonus" ? "bonus credit" : "gift card"} ${c.code}` };
    const j = out.findIndex((x) => x.kind === "credit" && x.state === "active" && x.ownerId === user.id);
    let credit: number;
    if (j >= 0) {
      credit = cents(out[j].balance + amt);
      out[j] = { ...out[j], amount: cents(out[j].amount + amt), balance: credit, entries: [...out[j].entries, entry] };
    } else {
      credit = amt;
      out.push({
        id: `gc_${now}_${crypto.randomBytes(4).toString("hex")}`,
        code: newCode(new Set(cards.map((x) => x.code))),
        token: crypto.randomBytes(24).toString("hex"),
        kind: "credit",
        amount: amt,
        balance: amt,
        occasion: "just-because",
        toName: user.name || c.toName,
        toEmail: lower(user.email),
        fromName: brand.shortName,
        fromEmail: "",
        fromUserId: "",
        orderId: "",
        state: "active",
        ownerId: user.id,
        createdAt: now,
        deliveredAt: now,
        entries: [entry],
      });
    }
    return { data: out, result: { ok: true, amount: amt, credit, card: out[i] } };
  });
}

/** Cards bought by this member (any state), for "Cards you've sent". */
export async function giftCardsSentBy(userId: string): Promise<GiftCard[]> {
  return (await allGiftCards()).filter((c) => c.kind === "gift" && c.fromUserId === userId).sort((a, b) => b.createdAt - a.createdAt);
}

/** Save a newly bought card, waiting for payment. */
export async function addAwaitingCard(args: Omit<GiftCard, "id" | "code" | "token" | "state" | "balance" | "createdAt" | "entries" | "kind">): Promise<GiftCard> {
  return store.mutate((cards) => {
    const card: GiftCard = {
      ...args,
      id: `gc_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`,
      code: newCode(new Set(cards.map((c) => c.code))),
      token: crypto.randomBytes(24).toString("hex"),
      kind: "gift",
      state: "awaiting",
      balance: args.amount,
      createdAt: Date.now(),
      entries: [],
    };
    return { data: [...cards, card], result: card };
  });
}

/**
 * Payment confirmed: activate the order's cards and give the buyer their
 * bonus. Safe to call more than once (only "awaiting" cards, or cards voided
 * by a cancel, change). Returns the cards that were just activated.
 */
export async function activateForOrder(orderId: string, findMember: (email: string) => Promise<{ id: string } | undefined>): Promise<{ done: GiftCard[]; scheduled: GiftCard[] }> {
  const pending = (await allGiftCards()).filter((c) => c.orderId === orderId && ((c.state === "awaiting" && !c.paidAt) || (c.state === "void" && c.voidReason === "cancelled")));
  if (!pending.length) return { done: [], scheduled: [] };
  // Look members up outside the write (it reads another store).
  const owners = new Map<string, string | undefined>();
  for (const c of pending) if (c.kind === "gift" && !c.ownerId) owners.set(c.id, (await findMember(lower(c.toEmail)))?.id);
  return store.mutate((cards) => {
    const now = Date.now();
    const done: GiftCard[] = [];
    const scheduled: GiftCard[] = [];
    const out = cards.slice();
    const taken = new Set(cards.map((c) => c.code));
    for (let i = 0; i < out.length; i++) {
      const c = out[i];
      if (c.orderId !== orderId) continue;
      if (!((c.state === "awaiting" && !c.paidAt) || (c.state === "void" && c.voidReason === "cancelled"))) continue;
      const wasAwaiting = c.state === "awaiting";
      // Scheduled send: paid now, but the card waits (hidden) until its time; the bonus is still given now.
      if (mustWait(c, now)) {
        out[i] = { ...c, state: "awaiting", paidAt: now, voidedAt: undefined, voidReason: undefined };
        scheduled.push(out[i]);
      } else {
      const unfreeze = !wasAwaiting && (c.frozen || 0) > 0 ? cents(c.frozen!) : 0;
      out[i] = {
        ...c,
        state: "active",
        balance: unfreeze ? cents(c.balance + unfreeze) : c.balance,
        frozen: undefined,
        deliveredAt: c.deliveredAt || now,
        ownerId: c.ownerId || owners.get(c.id),
        voidedAt: undefined,
        voidReason: undefined,
        entries: wasAwaiting || !c.entries.some((e) => e.ref === "issue") ? [...c.entries, { at: now, amount: c.amount, ref: "issue", orderId, note: c.kind === "bonus" ? "Bonus credit" : `Paid gift card` }] : [...c.entries, { at: now, amount: unfreeze, ref: "restore", orderId, note: "Order set back from cancelled" }],
      };
      done.push(out[i]);
      }
      // The buyer's bonus, once per gift card.
      if (c.kind === "gift" && (c.bonus || 0) > 0 && !out.some((b) => b.kind === "bonus" && b.bonusOf === c.id)) {
        const bonus: GiftCard = {
          id: `gc_${now}_${crypto.randomBytes(4).toString("hex")}`,
          code: newCode(taken),
          token: crypto.randomBytes(24).toString("hex"),
          kind: "bonus",
          amount: c.bonus!,
          balance: c.bonus!,
          occasion: c.occasion === "custom" ? "just-because" : c.occasion,
          toName: c.buyerName || c.fromName,
          toEmail: c.fromEmail,
          fromName: brand.shortName,
          fromEmail: "",
          fromUserId: "",
          bonusOf: c.id,
          orderId,
          state: "active",
          ownerId: c.fromUserId || undefined,
          createdAt: now,
          deliveredAt: now,
          entries: [{ at: now, amount: c.bonus!, ref: "issue", orderId, note: `Bonus for buying a ${giftMoney(c.amount)} gift card` }],
        };
        taken.add(bonus.code);
        out.push(bonus);
        done.push(bonus);
      }
    }
    return { data: done.length || scheduled.length ? out : null, result: { done, scheduled } };
  });
}

/** Scheduled cards whose send time has come (paid, still waiting). */
export async function dueScheduledCards(now = Date.now()): Promise<GiftCard[]> {
  return (await allGiftCards()).filter((c) => isScheduled(c) && (c.sendAt || 0) <= now);
}

/**
 * Release paid scheduled cards: activate them for the recipient (their account
 * if a member has that email). `ids` = only these (staff Send now, which sends
 * even before the time); otherwise every card that's due. Returns the cards released.
 */
export async function releaseScheduled(findMember: (email: string) => Promise<{ id: string } | undefined>, ids?: string[], now = Date.now()): Promise<GiftCard[]> {
  const want = (c: GiftCard) => isScheduled(c) && (ids ? ids.includes(c.id) : (c.sendAt || 0) <= now);
  const pending = (await allGiftCards()).filter(want);
  if (!pending.length) return [];
  const owners = new Map<string, string | undefined>();
  for (const c of pending) if (!c.ownerId) owners.set(c.id, (await findMember(lower(c.toEmail)))?.id);
  return store.mutate((cards) => {
    const done: GiftCard[] = [];
    const out = cards.map((c) => {
      if (!want(c)) return c;
      const card: GiftCard = {
        ...c,
        state: "active",
        deliveredAt: now,
        ownerId: c.ownerId || owners.get(c.id),
        entries: [...c.entries, { at: now, amount: c.amount, ref: "issue", orderId: c.orderId, note: "Paid gift card (scheduled send)" }],
      };
      done.push(card);
      return card;
    });
    return { data: done.length ? out : null, result: done };
  });
}

/** Staff: change when a waiting gift card is sent (paid or not yet paid). */
export async function rescheduleCard(id: string, sendAt: number): Promise<{ ok: true; before?: number; card: GiftCard } | { ok: false; error: string }> {
  type R = { ok: true; before?: number; card: GiftCard } | { ok: false; error: string };
  return store.mutate<R>((cards) => {
    const i = cards.findIndex((c) => c.id === id);
    const c = cards[i];
    if (!c || c.kind !== "gift" || c.state !== "awaiting") return { data: null, result: { ok: false, error: "Only a gift card that hasn't been sent yet can be rescheduled." } };
    const out = cards.slice();
    out[i] = { ...c, sendAt };
    return { data: out, result: { ok: true, before: c.sendAt, card: out[i] } };
  });
}

/** Remember the delivery email went out. */
export async function markEmailed(ids: string[]): Promise<void> {
  if (!ids.length) return;
  await store.mutate((cards) => {
    const out = cards.map((c) => (ids.includes(c.id) ? { ...c, emailedAt: Date.now() } : c));
    return { data: out, result: undefined };
  });
}

/** What's been spent from a card at checkout so far (net of anything put back). Staff edits don't count. */
export function spentFrom(c: GiftCard): number {
  return cents(-c.entries.filter((e) => !["issue", "staff", "restore", "cancel", "redeem", "unredeem"].includes(e.ref) && !/^(un)?redeem:/.test(e.ref) && !/^refund:/.test(e.ref)).reduce((n, e) => n + e.amount, 0));
}

/** What's been moved from a card to account credit (net of anything taken back by a cancel). */
export function redeemedFrom(c: GiftCard): number {
  return cents(-c.entries.filter((e) => e.ref === "redeem" || e.ref === "unredeem").reduce((n, e) => n + e.amount, 0));
}

/**
 * The gift card order was cancelled: void its cards (and the bonus).
 * A card that was already partly spent is voided too, and what's left on it
 * is frozen: it can't be spent, it's kept on the card, and
 * it comes back if the order is restored. Those cards are reported back with
 * how much was spent, so staff know what to refund.
 */
export async function voidForOrder(orderId: string): Promise<{ voided: number; spent: Array<{ card: GiftCard; spent: number; frozen: number }> }> {
  return store.mutate((cards) => {
    let voided = 0;
    const now = Date.now();
    const spent: Array<{ card: GiftCard; spent: number; frozen: number }> = [];
    const out = cards.slice();
    for (let i = 0; i < out.length; i++) {
      const c = out[i];
      if (c.kind === "credit" || c.orderId !== orderId || c.state === "void") continue;
      voided++;
      let used = c.state === "active" ? spentFrom(c) : 0;
      // Redeemed to account credit: take back what's still there, and count the rest as spent.
      const moved = c.state === "active" ? redeemedFrom(c) : 0;
      let back = 0;
      if (moved > 0) {
        const j = c.ownerId ? out.findIndex((x) => x.kind === "credit" && x.state === "active" && x.ownerId === c.ownerId) : -1;
        if (j >= 0) {
          back = cents(Math.min(moved, Math.max(0, out[j].balance)));
          if (back > 0) out[j] = { ...out[j], balance: cents(out[j].balance - back), entries: [...out[j].entries, { at: now, amount: -back, ref: `unredeem:${c.id}`, orderId, note: `Taken back: ${c.code}'s order was cancelled` }] };
        }
        used = cents(used + moved - back);
      }
      if (used > 0 || back > 0) {
        const left = cents(c.balance + back);
        const frozenCard: GiftCard = {
          ...c,
          state: "void",
          voidedAt: now,
          voidReason: "cancelled",
          balance: 0,
          frozen: left,
          entries: [
            ...c.entries,
            ...(back > 0 ? [{ at: now, amount: back, ref: "unredeem", orderId, note: "Taken back from account credit: order cancelled" }] : []),
            { at: now, amount: -left, ref: "cancel", orderId, note: "Frozen: order cancelled" },
          ],
        };
        if (used > 0) spent.push({ card: frozenCard, spent: used, frozen: left });
        out[i] = frozenCard;
        continue;
      }
      out[i] = { ...c, state: "void" as const, voidedAt: now, voidReason: "cancelled" as const, paidAt: undefined };
    }
    return { data: voided ? out : null, result: { voided, spent } };
  });
}

/** Staff: void one card (what's left can't be spent). */
export async function voidCard(id: string): Promise<GiftCard | null> {
  return store.mutate((cards) => {
    const i = cards.findIndex((c) => c.id === id);
    if (i === -1 || cards[i].state === "void") return { data: null, result: null };
    const out = cards.slice();
    out[i] = { ...cards[i], state: "void", voidedAt: Date.now(), voidReason: "staff" };
    return { data: out, result: out[i] };
  });
}

/** Most a staff edit can set one card's balance to. */
export const GIFT_ADJUST_MAX = 5000;

/**
 * Staff: set an active card's balance (Settings → Gift cards → Edit balance,
 * or the member's History → Gift cards & credit). Never below $0. The change
 * is kept on the card as a "staff" entry with the reason.
 * `by` (member History "Add" / "Take off"): change the balance by this much
 * from what it is at save time instead of setting it (newBalance is ignored).
 */
export async function adjustBalance(id: string, newBalance: number, reason: string, by?: number): Promise<{ ok: true; before: number; card: GiftCard } | { ok: false; error: string }> {
  const relative = typeof by === "number";
  if (relative && (!Number.isFinite(by) || cents(by as number) === 0)) return { ok: false, error: "Enter an amount to add or take off." };
  const fixed = cents(Number(newBalance));
  if (!relative) {
    if (!Number.isFinite(fixed) || fixed < 0) return { ok: false, error: "The balance can't go below $0." };
    if (fixed > GIFT_ADJUST_MAX) return { ok: false, error: `The balance can be at most ${giftMoney(GIFT_ADJUST_MAX)}.` };
  }
  const why = String(reason || "").trim().slice(0, 200);
  type R = { ok: true; before: number; card: GiftCard } | { ok: false; error: string };
  return store.mutate<R>((cards) => {
    const i = cards.findIndex((c) => c.id === id);
    const c = cards[i];
    if (!c || c.state !== "active") return { data: null, result: { ok: false, error: "Only an active card's balance can be changed." } };
    const target = relative ? cents(c.balance + (by as number)) : fixed;
    if (target < 0) return { data: null, result: { ok: false, error: `The balance can't go below $0 (it has ${giftMoney(c.balance)}).` } };
    if (target > GIFT_ADJUST_MAX) return { data: null, result: { ok: false, error: `The balance can be at most ${giftMoney(GIFT_ADJUST_MAX)}.` } };
    const delta = cents(target - c.balance);
    if (delta === 0) return { data: null, result: { ok: false, error: `It's already ${giftMoney(target)}.` } };
    const out = cards.slice();
    out[i] = { ...c, balance: target, entries: [...c.entries, { at: Date.now(), amount: delta, ref: "staff", note: why ? `Changed by staff: ${why}` : "Changed by staff" }] };
    return { data: out, result: { ok: true, before: c.balance, card: out[i] } };
  });
}

/**
 * Staff, from a member's History: give a member account
 * credit when they don't have an account credit record yet. Makes their one
 * credit record (same as "Redeem to my account" would) holding `amount`, with
 * a "staff" entry and the reason. If they already have one, it's added to it.
 */
export async function staffAddCredit(user: { id: string; email: string; name?: string }, amount: number, reason: string): Promise<{ ok: true; before: number; card: GiftCard } | { ok: false; error: string }> {
  const amt = cents(Number(amount));
  if (!Number.isFinite(amt) || amt <= 0) return { ok: false, error: "Enter an amount above $0." };
  const why = String(reason || "").trim().slice(0, 200);
  const note = why ? `Changed by staff: ${why}` : "Changed by staff";
  type R = { ok: true; before: number; card: GiftCard } | { ok: false; error: string };
  return store.mutate<R>((cards) => {
    const j = cards.findIndex((x) => x.kind === "credit" && x.state === "active" && x.ownerId === user.id);
    const now = Date.now();
    const entry: GiftCardEntry = { at: now, amount: amt, ref: "staff", note };
    const out = cards.slice();
    if (j >= 0) {
      const before = out[j].balance;
      const next = cents(before + amt);
      if (next > GIFT_ADJUST_MAX) return { data: null, result: { ok: false, error: `The balance can be at most ${giftMoney(GIFT_ADJUST_MAX)}.` } };
      out[j] = { ...out[j], balance: next, entries: [...out[j].entries, entry] };
      return { data: out, result: { ok: true, before, card: out[j] } };
    }
    if (amt > GIFT_ADJUST_MAX) return { data: null, result: { ok: false, error: `The balance can be at most ${giftMoney(GIFT_ADJUST_MAX)}.` } };
    const card: GiftCard = {
      id: `gc_${now}_${crypto.randomBytes(4).toString("hex")}`,
      code: newCode(new Set(cards.map((x) => x.code))),
      token: crypto.randomBytes(24).toString("hex"),
      kind: "credit",
      amount: 0,
      balance: amt,
      occasion: "just-because",
      toName: user.name || user.email,
      toEmail: lower(user.email),
      fromName: brand.shortName || brand.name,
      fromEmail: "",
      fromUserId: "",
      orderId: "",
      state: "active",
      ownerId: user.id,
      createdAt: now,
      deliveredAt: now,
      entries: [entry],
    };
    out.push(card);
    return { data: out, result: { ok: true, before: 0, card } };
  });
}

/** Staff: one member's gift cards (any state they hold or were sent, not awaiting) and their account credit record, for their History. */
export async function memberGiftCards(user: { id: string; email: string }): Promise<{ cards: GiftCard[]; credit: GiftCard | null }> {
  const all = await allGiftCards();
  const cards = all
    .filter((c) => c.kind !== "credit" && c.state !== "awaiting" && (c.ownerId === user.id || (!c.ownerId && belongsTo(c, user))))
    .sort((a, b) => (b.deliveredAt || b.createdAt) - (a.deliveredAt || a.createdAt));
  return { cards, credit: creditOf(all, user.id) || null };
}

/** Add a card to a member's account by its code. */
export async function claimByCode(user: { id: string; email: string }, rawCode: string): Promise<{ ok: true; card: GiftCard } | { ok: false; error: string }> {
  const code = normCode(rawCode);
  if (!code) return { ok: false, error: "That doesn't look like a gift card code (it's like GIFT-7KQM-2XWD)." };
  type R = { ok: true; card: GiftCard } | { ok: false; error: string };
  return store.mutate<R>((cards) => {
    const i = cards.findIndex((c) => c.code === code);
    const c = cards[i];
    if (!c || c.state === "awaiting" || c.kind === "credit") return { data: null, result: { ok: false, error: "We couldn't find a gift card with that code. Check it and try again." } };
    if (c.state === "void") return { data: null, result: { ok: false, error: "That gift card is no longer active." } };
    if (c.ownerId === user.id) return { data: null, result: { ok: true, card: c } };
    if (c.ownerId) return { data: null, result: { ok: false, error: "That gift card is already in someone's account." } };
    const out = cards.slice();
    out[i] = { ...c, ownerId: user.id };
    return { data: out, result: { ok: true, card: out[i] } };
  });
}

/**
 * Spend `amount` of a member's balance under `hold` (bonus credit first, then
 * the oldest cards). All or nothing: if the balance has changed, nothing is taken.
 */
export async function spendBalance(user: { id: string; email: string }, amount: number, hold: string, label: string): Promise<{ ok: true; fromCredit?: number } | { ok: false; error: string }> {
  const want = cents(amount);
  if (!(want > 0)) return { ok: true };
  type R = { ok: true; fromCredit?: number } | { ok: false; error: string };
  const rank = (k: GiftCard["kind"]) => (k === "bonus" ? 0 : k === "credit" ? 1 : 2);
  return store.mutate<R>((cards) => {
    const mine = cards
      .map((c, i) => ({ c, i }))
      .filter(({ c }) => c.state === "active" && c.balance > 0 && belongsTo(c, user))
      .sort((a, b) => (a.c.kind === b.c.kind ? (a.c.deliveredAt || 0) - (b.c.deliveredAt || 0) : rank(a.c.kind) - rank(b.c.kind)));
    const have = cents(mine.reduce((n, x) => n + x.c.balance, 0));
    if (have + 0.001 < want) return { data: null, result: { ok: false, error: `Your gift card balance is now ${giftMoney(have)}. Please check your order and try again.` } };
    const out = cards.slice();
    let left = want;
    let fromCredit = 0;
    for (const { c, i } of mine) {
      if (left <= 0) break;
      const take = cents(Math.min(c.balance, left));
      left = cents(left - take);
      if (c.kind === "credit") fromCredit = cents(fromCredit + take);
      out[i] = { ...c, ownerId: c.ownerId || user.id, balance: cents(c.balance - take), entries: [...c.entries, { at: Date.now(), amount: -take, ref: hold, note: label }] };
    }
    return { data: out, result: { ok: true, ...(fromCredit > 0 ? { fromCredit } : {}) } };
  });
}

/**
 * Pay by card for a member order (lib/cardGift.ts): the gift card the member
 * just paid for, made out to themselves and active at once. One per Stripe
 * session: a repeat returns the card already made.
 */
export async function addCardGiftCard(args: { sessionId: string; amount: number; orderId: string; user: { id: string; name: string; email: string }; ref: string }): Promise<{ card: GiftCard; fresh: boolean }> {
  return store.mutate<{ card: GiftCard; fresh: boolean }>((cards) => {
    const had = cards.find((c) => c.cardSession === args.sessionId);
    if (had) return { data: null, result: { card: had, fresh: false } };
    const now = Date.now();
    const card: GiftCard = {
      id: `gc_${now}_${crypto.randomBytes(4).toString("hex")}`,
      code: newCode(new Set(cards.map((c) => c.code))),
      token: crypto.randomBytes(24).toString("hex"),
      kind: "gift",
      amount: cents(args.amount),
      balance: cents(args.amount),
      occasion: "just-because",
      toName: args.user.name,
      toEmail: lower(args.user.email),
      fromName: args.user.name,
      fromEmail: lower(args.user.email),
      fromUserId: args.user.id,
      buyerName: args.user.name,
      orderId: args.orderId,
      state: "active",
      ownerId: args.user.id,
      createdAt: now,
      deliveredAt: now,
      cardSession: args.sessionId,
      entries: [{ at: now, amount: cents(args.amount), ref: "issue", orderId: args.orderId, note: `Paid by card for order #${args.ref}` }],
    };
    return { data: [...cards, card], result: { card, fresh: true } };
  });
}

/** Spend `amount` from one card under `hold`. All or nothing; false if it can't. */
export async function spendFromCard(cardId: string, amount: number, hold: string, label: string, orderId?: string): Promise<boolean> {
  const want = cents(amount);
  return store.mutate((cards) => {
    const i = cards.findIndex((c) => c.id === cardId);
    const c = cards[i];
    if (!c || c.state !== "active" || c.balance + 0.001 < want) return { data: null, result: false };
    const out = cards.slice();
    out[i] = { ...c, balance: cents(c.balance - want), entries: [...c.entries, { at: Date.now(), amount: -want, ref: hold, orderId, note: label }] };
    return { data: out, result: true };
  });
}

/** Undo one spendFromCard (the order didn't save). Only that card; other spends under the same hold stay. */
export async function unspendFromCard(cardId: string, amount: number, hold: string, orderId?: string): Promise<void> {
  const amt = cents(amount);
  await store.mutate((cards) => {
    const i = cards.findIndex((c) => c.id === cardId);
    if (i === -1) return { data: null, result: undefined };
    const out = cards.slice();
    out[i] = { ...cards[i], balance: cents(cards[i].balance + amt), entries: [...cards[i].entries, { at: Date.now(), amount: amt, ref: hold, orderId, note: "Put back: order didn't save" }] };
    return { data: out, result: undefined };
  });
}

/** Put back what an order spent (cancelled, or the order didn't save). Runs once per hold. */
export async function returnHold(hold: string, orderId?: string): Promise<number> {
  return store.mutate((cards) => {
    let back = 0;
    const out = cards.map((c) => {
      const spent = c.entries.filter((e) => e.ref === hold).reduce((n, e) => n + e.amount, 0);
      if (spent >= 0) return c;
      const amt = cents(-spent);
      back = cents(back + amt);
      return { ...c, balance: cents(c.balance + amt), entries: [...c.entries, { at: Date.now(), amount: amt, ref: hold, orderId, note: "Put back: order cancelled" }] };
    });
    return { data: back > 0 ? out : null, result: back };
  });
}

/** Order set back from cancelled: take the same amounts again, as far as the cards still allow. */
export async function retakeHold(hold: string, orderId?: string): Promise<{ taken: number; wanted: number }> {
  return store.mutate((cards) => {
    let taken = 0, wanted = 0;
    const out = cards.map((c) => {
      const mine = c.entries.filter((e) => e.ref === hold);
      const firstSpend = -mine.filter((e) => e.amount < 0).slice(0, 1).reduce((n, e) => n + e.amount, 0);
      const net = mine.reduce((n, e) => n + e.amount, 0);
      if (!(firstSpend > 0) || net < 0) return c; // never spent, or still spent
      wanted = cents(wanted + firstSpend);
      const take = cents(Math.min(firstSpend, c.state === "active" ? c.balance : 0));
      if (take <= 0) return c;
      taken = cents(taken + take);
      return { ...c, balance: cents(c.balance - take), entries: [...c.entries, { at: Date.now(), amount: -take, ref: hold, orderId, note: "Order set back from cancelled" }] };
    });
    return { data: taken > 0 ? out : null, result: { taken, wanted } };
  });
}

/**
 * Refund to card (lib/refunds.ts): what's still unspent on the cards a gift card
 * order paid for (never the bonus or account credit; a card redeemed to credit
 * only counts for what's still on the card itself).
 */
export function unspentFor(cards: GiftCard[], orderId: string): number {
  return cents(cards.filter((c) => c.orderId === orderId && c.kind === "gift" && (c.state === "active" || isScheduled(c))).reduce((n, c) => n + Math.max(0, c.balance), 0));
}

/**
 * Refund to card: take `amount` off the unspent balance of the order's cards
 * under `refund:<id>`, before the money goes back through Stripe, so the same
 * money is never both refunded and still spendable. All or nothing. A card left
 * at $0 by it is voided ("refunded") when `voidEmpty` is set.
 */
export async function takeForRefund(orderId: string, amount: number, refundId: string, voidEmpty: boolean): Promise<{ ok: true; cards: string[] } | { ok: false; unspent: number }> {
  const want = cents(amount);
  type R = { ok: true; cards: string[] } | { ok: false; unspent: number };
  return store.mutate<R>((cards) => {
    const have = unspentFor(cards, orderId);
    if (have + 0.001 < want) return { data: null, result: { ok: false, unspent: have } };
    const out = cards.slice();
    const touched: string[] = [];
    let left = want;
    const now = Date.now();
    for (let i = 0; i < out.length && left > 0; i++) {
      const c = out[i];
      if (c.orderId !== orderId || c.kind !== "gift" || !(c.state === "active" || isScheduled(c)) || !(c.balance > 0)) continue;
      const take = cents(Math.min(c.balance, left));
      left = cents(left - take);
      const balance = cents(c.balance - take);
      out[i] = {
        ...c,
        balance,
        entries: [...c.entries, { at: now, amount: -take, ref: `refund:${refundId}`, orderId, note: "Refunded to the card it was paid with" }],
        ...(voidEmpty && balance <= 0 ? { state: "void" as const, voidedAt: now, voidReason: "refunded" as const } : {}),
      };
      touched.push(c.code);
    }
    return { data: touched.length ? out : null, result: { ok: true, cards: touched } };
  });
}

/** Stripe refused the refund: put back what takeForRefund took (and un-void). */
export async function putBackRefund(refundId: string): Promise<void> {
  const ref = `refund:${refundId}`;
  await store.mutate((cards) => {
    let changed = false;
    const out = cards.map((c) => {
      const net = c.entries.filter((e) => e.ref === ref).reduce((n, e) => n + e.amount, 0);
      if (!(net < 0)) return c;
      changed = true;
      const back = cents(-net);
      const unvoid = c.state === "void" && c.voidReason === "refunded";
      return {
        ...c,
        balance: cents(c.balance + back),
        entries: [...c.entries, { at: Date.now(), amount: back, ref, note: "Put back: the refund didn't go through" }],
        ...(unvoid ? { state: "active" as const, voidedAt: undefined, voidReason: undefined } : {}),
      };
    });
    return { data: changed ? out : null, result: undefined };
  });
}

/** What a member sees for a card (never another person's email, and no token). */
export type WalletCard = {
  id: string;
  code: string;
  kind: GiftCard["kind"];
  amount: number;
  balance: number;
  occasion: GiftOccasion;
  toName: string;
  fromName: string;
  note?: string;
  design?: GiftDesign;
  state: GiftCard["state"];
  deliveredAt?: number;
  redeemedAt?: number;
  link: string;
};
export function toWalletCard(c: GiftCard): WalletCard {
  return {
    id: c.id,
    code: c.code,
    kind: c.kind,
    amount: c.amount,
    balance: c.balance,
    occasion: c.occasion,
    toName: c.toName,
    fromName: c.fromName,
    note: c.kind === "gift" ? c.note : undefined,
    design: c.kind === "gift" ? c.design : undefined,
    state: c.state,
    deliveredAt: c.deliveredAt,
    ...(c.redeemedAt ? { redeemedAt: c.redeemedAt } : {}),
    link: `/gift/${c.token}`,
  };
}

export { occasionLabel } from "./giftCardRules";
