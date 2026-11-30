/**
 * What staff already handled, for the Manager's take ("Stuff
 * is coming up that was resolved long ago"). The review used to read flagged
 * Concierge chats with no date and no word that the customer's request
 * (Assistant → Handed to the team) was resolved, so it raised an
 * 18-day-old, resolved capsule report as something to watch.
 *
 * Now the review gets every request with its status and dates, chats that a
 * resolved request already covers are left out, and `isHandledNote` is the
 * last word: a Missed / Watch note or a suggestion about a customer whose
 * requests are all resolved is dropped unless it names one of their orders
 * or an amount (a new, real problem). Pure (no imports) for the unit check.
 */

export type RequestLite = { name: string; email: string; topic: string; at: number; status?: "open" | "resolved"; resolvedAt?: number; summary?: string };
export type ChatLite = { who: string; lastAt: number; audience?: string };

const DAY = 86_400_000;
const norm = (s: string) => s.trim().toLowerCase();

/** "Jen Lee <jen@x.com>" → jen@x.com (empty when there's none). */
export function emailOf(who: string): string {
  const m = who.match(/<([^<>\s]+@[^<>\s]+)>/);
  return m ? norm(m[1]) : /^[^\s@]+@[^\s@]+$/.test(who.trim()) ? norm(who) : "";
}

/** "Jen Lee <jen@x.com>" → "Jen Lee". */
export function nameOf(who: string): string {
  return who.replace(/<[^>]*>/g, "").replace(/·.*$/, "").trim();
}

const isOpen = (r: RequestLite) => (r.status ?? "open") === "open";
const keyOf = (name: string, email: string) => norm(email) || norm(name);

/**
 * People whose requests are all resolved: nothing is waiting on staff for
 * them. Someone with any open request isn't here (their open one is real).
 */
export function handledPeople(requests: RequestLite[]): Array<{ name: string; email: string; resolvedAt: number }> {
  const by = new Map<string, RequestLite[]>();
  for (const r of requests) {
    const k = keyOf(r.name, r.email);
    if (k) by.set(k, [...(by.get(k) || []), r]);
  }
  const out: Array<{ name: string; email: string; resolvedAt: number }> = [];
  for (const rs of Array.from(by.values())) {
    if (rs.some(isOpen)) continue;
    const last = rs.reduce((a, b) => ((b.resolvedAt || b.at) > (a.resolvedAt || a.at) ? b : a));
    out.push({ name: last.name.trim(), email: norm(last.email), resolvedAt: last.resolvedAt || last.at });
  }
  return out;
}

/**
 * A chat staff already dealt with: the same customer has a resolved request
 * from after (or within a day before the end of) that chat, and no open one.
 */
export function chatHandled(chat: ChatLite, requests: RequestLite[]): boolean {
  const email = emailOf(chat.who);
  const name = norm(nameOf(chat.who));
  if (!email && (!name || name === "visitor" || name === "staff")) return false;
  const mine = requests.filter((r) => (email && norm(r.email) === email) || (!email && norm(r.name) === name));
  if (!mine.length || mine.some(isOpen)) return false;
  return mine.some((r) => r.at >= chat.lastAt - DAY && (r.resolvedAt || r.at) >= chat.lastAt - DAY);
}

const ORDER_REF = /#[A-Z0-9]{6}\b|\b(?=[A-Z0-9]*\d)(?=[A-Z0-9]*[A-Z])[A-Z0-9]{6}\b/;
const AMOUNT = /\$\s?\d/;

/** Does the note name this person (full name, or "First's" / first + last initial)? */
function names(text: string, name: string): boolean {
  const parts = name.split(/\s+/).filter((p) => /^[A-Za-z][A-Za-z'’-]+$/.test(p));
  if (!parts.length) return false;
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (parts.length >= 2 && new RegExp(`\\b${esc(parts[0])}\\s+${esc(parts[parts.length - 1])}\\b`, "i").test(text)) return true;
  return false;
}

/**
 * A note or suggestion about something staff already resolved: it names a
 * customer whose requests are all resolved, and names none of their orders
 * or an amount (which would make it a new problem worth showing).
 */
export function isHandledNote(text: string, handled: Array<{ name: string }>): boolean {
  if (ORDER_REF.test(text) || AMOUNT.test(text)) return false;
  return handled.some((h) => names(text, h.name));
}

const fmt = (t: number, timeZone: string) => new Date(t).toLocaleString("en-US", { timeZone, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const ageDays = (t: number, now: number) => Math.max(0, Math.floor((now - t) / DAY));

/** The CUSTOMER REQUESTS section of the review's material. */
export function requestsSection(requests: RequestLite[], now = Date.now(), timeZone = "UTC"): string {
  const open = requests.filter(isOpen).sort((a, b) => a.at - b.at);
  const done = requests.filter((r) => !isOpen(r) && (r.resolvedAt || r.at) > now - 30 * DAY).sort((a, b) => (b.resolvedAt || b.at) - (a.resolvedAt || a.at));
  const line = (r: RequestLite) => `${r.name || "Visitor"} (${r.topic}) asked ${fmt(r.at, timeZone)}, ${ageDays(r.at, now)} days ago: ${(r.summary || "").replace(/\s+/g, " ").slice(0, 160)}`;
  return [
    `OPEN (waiting on staff):\n${open.slice(0, 15).map(line).join("\n") || "(none)"}`,
    `RESOLVED IN THE LAST 30 DAYS (staff already handled these; never raise them again):\n${done.slice(0, 25).map((r) => `RESOLVED ${fmt(r.resolvedAt || r.at, timeZone)} — ${line(r)}`).join("\n") || "(none)"}`,
  ].join("\n");
}

/** A note staff swiped away (Done or Delete) on the Manager's take. */
export type ClearedNote = { kind: "missed" | "concerns" | "insights" | "wins"; text: string; how: "done" | "deleted"; at: number };

const wordSet = (s: string) => new Set(s.toLowerCase().replace(/[^a-z0-9#$ ]+/g, " ").split(/\s+/).filter((w) => w.length > 2));
const refs = (s: string) => new Set(s.match(/#[A-Z0-9]{6}\b|\b(?=[A-Z0-9]*\d)(?=[A-Z0-9]*[A-Z])[A-Z0-9]{6}\b/g)?.map((r) => r.replace("#", "")) || []);

/**
 * Is a new note the same thing as one staff already cleared? The same order
 * number, or mostly the same words. Later reviews never bring it back.
 */
export function sameAsCleared(text: string, cleared: ClearedNote[]): boolean {
  const w = wordSet(text);
  const r = refs(text);
  return cleared.some((c) => {
    if (c.text === text) return true;
    const cr = refs(c.text);
    if (r.size && Array.from(r).some((x) => cr.has(x))) return true;
    const cw = wordSet(c.text);
    if (!w.size || !cw.size) return false;
    let both = 0;
    w.forEach((x) => { if (cw.has(x)) both++; });
    return both / Math.min(w.size, cw.size) >= 0.7;
  });
}

/** Cleared notes worth remembering: the last 30 days, newest first, at most 60. */
export function keepCleared(list: ClearedNote[] | undefined, now = Date.now()): ClearedNote[] {
  return (list || []).filter((c) => c && typeof c.text === "string" && c.at > now - 30 * DAY).sort((a, b) => b.at - a.at).slice(0, 60);
}
