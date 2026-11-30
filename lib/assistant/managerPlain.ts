/**
 * Plain English for the Manager's take ("These missed items
 * are unclear ... This needs to be always plain English, with an elementary
 * simple explanation / action when applicable").
 *
 * Every Missed / Watch / Insights / Going well item is a short note in
 * everyday words: what happened, named in a human way (a customer and their
 * order number), and, for Missed and Watch, ONE thing to do (`todo`), saying
 * where to tap. `plainProblems` finds what breaks those rules (the review then
 * asks the model once to rewrite), and `tidyItem` is the last word: it drops
 * sentences that still talk about "the log" or "this window", drops "nothing
 * happened" notes, swaps stiff words for plain ones and trims long notes.
 * Pure (no imports) so the unit check can load it on its own.
 */

export type ManagerItem = { text: string; todo?: string };
export type ItemKind = "missed" | "concerns" | "insights" | "wins";

/** Most words a sentence may have. */
export const MAX_WORDS = 22;
/** Most sentences in a note (the to-do is one more). */
export const MAX_SENTENCES = 2;

/** Talk about the material instead of the shop: never shown. */
const BANNED: RegExp[] = [
  /\blog excerpts?\b/i,
  /\bexcerpts?\b/i,
  /\b(?:this|the|that|review|time|log) window\b/i,
  /\b(?:this|the|in the|in this) log\b/i, // "Settings → Activity log" (a place to tap) is fine
  /\blog entr(?:y|ies)\b/i,
  /\bentries\b/i,
  /\baudit\b/i,
  /\b(?:appears?|shown|shows?|showed|visible|recorded|listed|logged) (?:in|on) (?:the|this)\b/i,
  /\bwithout details\b/i,
  /\b(?:snapshot|payload|json|null|undefined)\b/i,
  /\b[a-z]+(?:_[a-z]+)*\.[a-z]+(?:_[a-z]+)*\b/, // raw action names like order.pickup_ready
  /\b[a-z]+_[a-z_]+\b/, // snake_case keys like pickup_ready
];

/** A note that only says nothing went wrong. Not something missed or to watch. */
const NOTHING = /^(?:there (?:were|was|are|is) no|no (?:pickup|failed|unusual|errors?|problems?|issues?|sign)|nothing\b)|\b(?:shows?|showed|found|finds|see|saw) no\b|\bdoes(?:n't| not) show\b|\bno (?:sign|signs|evidence|record|records) of\b/i;

/**
 * A non-finding ("Like wtf does this even mean. Prob shouldn't
 * be there"): the manager guessing, or talking about what it could or couldn't
 * see. Never a Missed or Watch note.
 */
const UNSURE = /\bcan(?:'t|not| not)? be (?:confirmed|seen|told|found|checked)\b|\b(?:cannot|can't|couldn't|could not|unable to|not able to) (?:confirm|tell|see|find|verify|check)\b|\bvisible\b|\bcut[- ]off\b|\bshown\b|\b(?:not clear|unclear)\b|\bno affected\b|\bif any\b|\bmentions? checking\b|\boverall\b|\bmay or may not\b/i;

/** Words that aren't a name even with a capital letter. */
const NOT_NAMES = new Set("I Venmo Zelle Orders Order Settings Members Member Products Product Marketing Assistant Concierge Today Missed Watch Insights Activity Analytics Retail Events Ambassadors Overview Mark Sort Ready Completed Paid Unpaid Open Tap".split(" "));
const NUMBER_WORDS = /\b(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|a dozen)\s+(?!of\b)\w+/i;

/**
 * A Missed or Watch note must point at something real: an order number, an
 * amount, a count, a person's or product's name, or a switch that was turned
 * on or off. Without one it's a vague worry, not a finding.
 */
export function concrete(text: string): boolean {
  if (/#?\b(?=[A-Z0-9]*\d)(?=[A-Z0-9]*[A-Z])[A-Z0-9]{6}\b/.test(text) || /#[A-Z0-9]{6}\b/.test(text)) return true; // order number
  if (/\$\s?\d/.test(text) || /\b\d+\b/.test(text) || NUMBER_WORDS.test(text)) return true; // amount or count
  if (/\b(?:turned|switched) (?:on|off)\b/i.test(text)) return true;
  for (const s of sentences(text)) {
    const all = s.split(/\s+/);
    // The first word is capitalised anyway: it counts only as "Jen's" or "Jen Lee".
    if (/^[A-Z][a-z]+'s$/.test(all[0] || "") && !NOT_NAMES.has(all[0].slice(0, -2))) return true;
    if (/^[A-Z][a-z]+$/.test(all[0] || "") && /^[A-Z][a-z]+(?:'s)?[,.]?$/.test(all[1] || "") && !NOT_NAMES.has(all[0])) return true;
    const ws = all.slice(1);
    if (ws.some((w) => /^[A-Z][a-z]+(?:'s)?[,.]?$/.test(w) && !NOT_NAMES.has(w.replace(/(?:'s)?[,.]?$/, "")))) return true;
  }
  return false;
}

/** Stiff words and their everyday swap. */
const SWAPS: Array<[RegExp, string]> = [
  [/\bverify\b/g, "check"],
  [/\bVerify\b/g, "Check"],
  [/\bverified\b/g, "checked"],
  [/\bensure\b/g, "make sure"],
  [/\bEnsure\b/g, "Make sure"],
  [/\butili[sz]e\b/g, "use"],
  [/\bprior to\b/gi, "before"],
  [/\bsubsequently\b/gi, "then"],
  [/\bapproximately\b/gi, "about"],
  [/\bcommence\b/gi, "start"],
  [/\bin order to\b/gi, "to"],
  [/\bresulting\b/gi, ""],
];

const words = (s: string) => s.split(/\s+/).filter(Boolean).length;
const clean = (s: string) => s.replace(/\s+/g, " ").replace(/\s+([.,;!?])/g, "$1").trim();

/** Split into sentences, keeping order refs like #3MCBUB and $162.00 whole. */
export function sentences(s: string): string[] {
  return clean(s)
    .split(/(?<=[.!?])\s+(?=[A-Z0-9"“$#(])/)
    .map((x) => x.trim())
    .filter(Boolean);
}

/** A model's item: a plain string (older briefings) or { text|what, todo|do }. */
export function asItem(x: unknown): ManagerItem | null {
  if (typeof x === "string") return x.trim() ? { text: x.trim() } : null;
  if (!x || typeof x !== "object") return null;
  const o = x as Record<string, unknown>;
  const text = [o.text, o.what, o.say].find((v) => typeof v === "string" && v.trim()) as string | undefined;
  if (!text) return null;
  const todo = [o.todo, o.do, o.action].find((v) => typeof v === "string" && v.trim()) as string | undefined;
  return todo ? { text: text.trim(), todo: todo.trim() } : { text: text.trim() };
}

const needsTodo = (kind: ItemKind) => kind === "missed" || kind === "concerns";

/** What breaks the plain-English rules (empty = fine). */
export function plainProblems(item: ManagerItem, kind: ItemKind): string[] {
  const out: string[] = [];
  const all = `${item.text} ${item.todo || ""}`;
  for (const re of BANNED) if (re.test(all)) out.push(`talks about the records, not the shop (“${all.match(re)![0]}”)`);
  if (needsTodo(kind) && !item.todo && NOTHING.test(item.text)) out.push("only says nothing went wrong");
  if (UNSURE.test(item.text)) out.push(`guesses or talks about what it could see (“${item.text.match(UNSURE)![0]}”)`);
  if (needsTodo(kind) && !concrete(item.text)) out.push("doesn't name an order, customer, amount or setting");
  const ss = sentences(item.text);
  if (ss.length > MAX_SENTENCES) out.push(`${ss.length} sentences (at most ${MAX_SENTENCES})`);
  for (const s of [...ss, ...(item.todo ? sentences(item.todo) : [])]) if (words(s) > MAX_WORDS) out.push(`a ${words(s)}-word sentence (at most ${MAX_WORDS})`);
  if (needsTodo(kind) && !item.todo) out.push("no thing to do");
  if (item.todo && sentences(item.todo).length > 1) out.push("more than one thing to do");
  return out;
}

function tidySentence(s: string): string {
  let t = s;
  for (const [re, to] of SWAPS) t = t.replace(re, to);
  t = clean(t);
  if (words(t) > MAX_WORDS) {
    // Cut at the last comma or "and" before the limit, else at the limit.
    const ws = t.split(" ");
    let cut = ws.slice(0, MAX_WORDS).join(" ");
    const at = Math.max(cut.lastIndexOf(", "), cut.lastIndexOf(" and "), cut.lastIndexOf(" but "));
    if (at > cut.length / 2) cut = cut.slice(0, at);
    t = cut.replace(/[,;:]$/, "") + ".";
  }
  return t.charAt(0).toUpperCase() + t.slice(1);
}

const okSentence = (s: string) => !BANNED.some((re) => re.test(s));

/** The last word on an item: null when nothing plain is left to show. */
export function tidyItem(item: ManagerItem, kind: ItemKind): ManagerItem | null {
  // "Nothing went wrong" isn't a thing missed or to watch (a real problem comes with a step).
  if (needsTodo(kind) && !item.todo && NOTHING.test(item.text)) return null;
  // A guess is not a finding: drop the whole Missed / Watch note.
  if (needsTodo(kind) && UNSURE.test(item.text)) return null;
  let ss = sentences(item.text).filter(okSentence).filter((s) => !UNSURE.test(s));
  if (needsTodo(kind) && ss.length > 1) ss = ss.filter((s, i) => i === 0 || !NOTHING.test(s));
  if (!ss.length) return null;
  // Nothing real to point at (no order, customer, amount or setting): leave it out.
  if (needsTodo(kind) && !concrete(ss.join(" "))) return null;
  const text = ss.slice(0, MAX_SENTENCES).map(tidySentence).join(" ").slice(0, 300);
  const firstTodo = item.todo ? sentences(item.todo).filter(okSentence)[0] : undefined;
  const todo = firstTodo ? tidySentence(firstTodo).slice(0, 200) : undefined;
  return todo ? { text, todo } : { text };
}

/** A plain list from whatever the model sent: at most `n`, tidied, no repeats. */
export function plainList(v: unknown, kind: ItemKind, n = 5): ManagerItem[] {
  const out: ManagerItem[] = [];
  for (const x of Array.isArray(v) ? v : []) {
    const it = asItem(x);
    const t = it && tidyItem(it, kind);
    if (t && !out.some((o) => o.text === t.text)) out.push(t);
    if (out.length >= n) break;
  }
  return out;
}

/** The headline: one short plain sentence. */
export function plainHeadline(s: string): string {
  const first = sentences(s).filter(okSentence)[0] || "";
  return first ? tidySentence(first).slice(0, 200) : "";
}

/** A button label: a few plain words, no jargon, no full stop. */
export function plainTitle(s: string): string {
  let t = s;
  for (const [re, to] of SWAPS) t = t.replace(re, to);
  t = clean(t).replace(/[.]+$/, "");
  const ws = t.split(" ");
  if (ws.length > 7) t = ws.slice(0, 7).join(" ").replace(/(?:\s+(?:the|a|an|for|to|of|on|in|and|or|with|by|at))+$/i, "");
  return (t.charAt(0).toUpperCase() + t.slice(1)).slice(0, 48);
}

export const titleProblems = (s: string) => (words(s) > 7 || BANNED.some((re) => re.test(s)) ? ["label is long or uses jargon"] : []);

/** Old briefings saved items as plain strings; show both the same way. */
export function itemsOf(v: unknown): ManagerItem[] {
  return (Array.isArray(v) ? v : []).map(asItem).filter((x): x is ManagerItem => !!x);
}

/** Rules every note follows, shared by the review and its one rewrite. */
export const PLAIN_RULES = `HOW TO WRITE EVERY NOTE (staff read this on a phone between customers; write so a 10-year-old could follow it):
- Say what happened in the shop, in everyday words. At most ${MAX_SENTENCES} short sentences, each under ${MAX_WORDS} words.
- Name people and orders the human way: "Sam Lee's order #3MCBUB ($162)". Never a bare code list like "NAGZ16, OY3HVU and GA0XSK".
- Say what it means for the shop (money not counted, a customer waiting, a card not shown).
- Never talk about your notes or records: no "log", "excerpt", "entries", "window", "material", "snapshot", "no details", action names like order.pickup_ready, or code words with dots or underscores.
- Never write a note that only says nothing went wrong ("no failed actions", "this does not show..."). Leave that list empty instead.
- Only list a Missed or Watch note you can point to: a named customer, an order number, an amount, or a setting that was turned on or off. If you can't confirm a problem, leave it out. Never describe what you could or couldn't see, or say something "can't be confirmed". An empty list is a good answer.
- Every Missed and Watch note has "do": ONE short step, starting with a verb, saying where to tap. Use these real places: Orders → Venmo / Zelle payments → Mark paid / Not a match / Sort by hand; Orders → open the order → Ready for pickup / Mark paid / Completed; Members → open the member; Products; Marketing (campaigns, sitewide sales); Settings → Gift cards; Settings → Activity log (to see who changed something); Assistant (Concierge settings). Insights and Going well don't need one.
- Use simple words: "check" not "verify", "paid" not "payment status", "waiting" not "pending".`;
