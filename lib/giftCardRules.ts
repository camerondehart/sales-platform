// Gift card rules shared by the shop page, checkout and the server
//. No Node imports, so client components can use it.

import { pacificToMs } from "./periods";
import { brand } from "./brand";

export type GiftOccasion = "birthday" | "holidays" | "just-because" | "thank-you" | "custom";

export const GIFT_OCCASIONS: Array<{ key: GiftOccasion; label: string; line: string }> = [
  { key: "birthday", label: "Birthday", line: "Happy birthday" },
  { key: "holidays", label: "Holidays", line: "Happy holidays" },
  { key: "just-because", label: "Just because", line: "Just because" },
  { key: "thank-you", label: "Thank you", line: "With thanks" },
];

/** "Other": the buyer describes it and the Concierge designs it (lib/giftDesign.ts). Not in GIFT_OCCASIONS so the four house cards stay as they are. */
export const CUSTOM_OCCASION = { key: "custom" as const, label: "Other", line: "A gift for you" };

export function occasionOf(key: unknown): GiftOccasion {
  if (key === "custom") return "custom";
  return GIFT_OCCASIONS.some((o) => o.key === key) ? (key as GiftOccasion) : "just-because";
}

/** Preset amounts on the gift card page. */
export const GIFT_AMOUNTS = [25, 50, 100, 150, 200, 250, 300, 500];
/** Custom amounts are whole dollars in this range. */
export const GIFT_MIN = 10;
export const GIFT_MAX = 1000;
export const GIFT_NOTE_MAX = 240;

/** Buyer bonus: `per` dollars of credit for every full `step` dollars of gift card (default $5 per $50), at most `max` per card. */
export type GiftBonusRule = { enabled: boolean; per: number; step: number; max?: number };
export const DEFAULT_GIFT_BONUS: GiftBonusRule = { enabled: true, per: 5, step: 50, max: 20 };

export function giftBonusFor(amount: number, rule: GiftBonusRule | null | undefined): number {
  if (!rule || !rule.enabled) return 0;
  const step = Math.floor(Number(rule.step) || 0);
  const per = Math.round((Number(rule.per) || 0) * 100) / 100;
  if (step <= 0 || per <= 0 || !(amount > 0)) return 0;
  const bonus = Math.floor(amount / step) * per;
  const max = Number(rule.max);
  return Number.isFinite(max) && max > 0 ? Math.min(bonus, max) : bonus;
}

/** A gift card amount the shop accepts: whole dollars, GIFT_MIN–GIFT_MAX. */
export function validGiftAmount(n: unknown): number | null {
  const v = Number(n);
  if (!Number.isFinite(v) || Math.floor(v) !== v) return null;
  return v >= GIFT_MIN && v <= GIFT_MAX ? v : null;
}

/** Money as "$50" or "$12.50". */
export function giftMoney(n: number): string {
  return Number.isInteger(n) ? `$${n}` : `$${n.toFixed(2)}`;
}

/** How much of a balance an order uses: never more than the order. */
export function giftApplies(balance: number, orderTotal: number): number {
  const v = Math.min(Math.max(0, balance), Math.max(0, orderTotal));
  return Math.round(v * 100) / 100;
}

export const occasionLabel = (k: string) => (occasionOf(k) === "custom" ? "Custom" : GIFT_OCCASIONS.find((o) => o.key === occasionOf(k))?.label || "Gift");

/**
 * How the balance line on an order reads: "Gift card",
 * "Account credit" when it all came from account credit, or both.
 */
export function giftLineLabel(applied?: number, fromCredit?: number): string {
  const a = Math.max(0, applied || 0), c = Math.max(0, fromCredit || 0);
  if (!(c > 0)) return "Gift card";
  return c + 0.001 >= a ? "Account credit" : "Gift card & credit";
}

/**
 * Pay by card for a member order (lib/cardGift.ts): the card
 * buys a gift card worth the order total rounded UP to the next whole $5
 * ($20.00 stays $20.00). Worked in cents so $20.00 never becomes $25.
 */
export function giftCardCharge(total: number): number {
  const c = Math.round(total * 100);
  return c <= 0 ? 0 : (Math.ceil(c / 500) * 500) / 100;
}

/**
 * Scheduled send:
 * the buyer picks a date and time in brand.timezone and time; the card is paid for now and the
 * recipient's email goes out then (the 15-minute cron, lib/giftCardDelivery.ts).
 */
export const GIFT_SCHEDULE_MAX_DAYS = 365;
/** Times offered on the gift card page, as "HH:mm" in brand.timezone (7 am to 9 pm, on the hour). */
export const GIFT_SEND_TIMES = Array.from({ length: 15 }, (_, i) => `${String(i + 7).padStart(2, "0")}:00`);
export const GIFT_SEND_DEFAULT_TIME = "09:00";

/** "2026-12-25T09:00" (brand.timezone) → epoch ms, if it's a later time within a year; else an error to show. */
export function validSendAt(local: unknown, now = Date.now()): { ok: true; at: number } | { ok: false; error: string } {
  const t = pacificToMs(String(local || ""));
  if (!Number.isFinite(t)) return { ok: false, error: "Pick a date to send the card." };
  if (t <= now + 5 * 60_000) return { ok: false, error: "Pick a send time later than now." };
  if (t > now + GIFT_SCHEDULE_MAX_DAYS * 86_400_000) return { ok: false, error: "Pick a send date within the next year." };
  return { ok: true, at: t };
}

/** "Thu, Dec 25 at 9:00 AM" in brand.timezone. */
export function giftSendLabel(t: number): string {
  const d = new Date(t);
  const day = d.toLocaleDateString("en-US", { timeZone: brand.timezone, weekday: "short", month: "short", day: "numeric" });
  const time = d.toLocaleTimeString("en-US", { timeZone: brand.timezone, hour: "numeric", minute: "2-digit" });
  return `${day} at ${time}`;
}
