// Content check for custom gift cards: the buyer's
// description, the words for the card, and what the Concierge sends back.
//
// The rule: be permissive. Swearing, crude and dark humour are fine; only
// block what's ILLEGAL: sexual content involving minors, threats of violence,
// selling illegal drugs, someone's private numbers (SSN, card numbers).
// This quick word check runs first (no model: free and instant); the
// Concierge judges the same rule itself (`ok` in its recipe), which catches
// what a word list can't. Declines are friendly and never say which rule was
// hit. No Node imports, so the page can share it.

export const DECLINE_MESSAGE =
  "Our Concierge can't paint that one, sorry! Try another idea for the card.";

const MINOR = /\b(child|children|kids?|minors?|under\s*age|underage|pre\s*teens?|preteens?|teens?|toddlers?|bab(y|ies)|little\s*(girl|boy)s?|school\s*(girl|boy)s?|1[0-7]\s*(yo|y\/o|years?\s*old)|[1-9]\s*(yo|y\/o|years?\s*old))\b/;
const SEXUAL = /\b(sex|sexy|sexual|nude|nudes|naked|porn\w*|nsfw|xxx|erotic\w*|fetish\w*|horny|orgasm\w*|boobs?|tits?|penis|dicks?|cocks?|pussy|vagina|cum|blow\s*jobs?|lewd)\b/;
const CSAM = /\b(cp|csam|loli|lolicon|shota|pedo\w*|paedo\w*|jailbait)\b/;
const THREAT = [
  /\bi\s*(will|'?ll|am going to|'?m going to|'?m gonna|gonna)\s*(kill|murder|shoot|stab|hurt|strangle|bomb|beat)\b/,
  /\b(kill|murder|shoot|stab)\s*(you|u|him|her|them|ur|your\s*(family|kids|wife|husband))\b/,
  /\byou('?re| are)\s*(dead|next|going to die|gonna die)\b/,
  /\bshoot\s*up\s*(the|a|your|my)?\s*\w*/, /\bbomb\s*threat\b/, /\b(plant|planted|planting)\s*a\s*bomb\b/,
];
const DRUG_SALE = /\b(sell\w*|buy\w*|for\s*sale|dealer|plug|hit\s*me\s*up|dm\s*(me|for))\b.{0,30}\b(cocaine|coke|meth|heroin|fentanyl|crack|molly|mdma|xanax|oxy\w*|percs?|perc\d+|ketamine|ket)\b|\b(cocaine|coke|meth|heroin|fentanyl|crack|molly|mdma|xanax|oxy\w*|ketamine)\b.{0,30}\b(for\s*sale|dm\s*me|hit\s*me\s*up)\b/;
const SSN = /\b\d{3}[-\s]\d{2}[-\s]\d{4}\b/;
const CARD_NUMBER = /\b(?:\d[ -]?){13,19}\b/;

/** Lower-case, undo common look-alike spelling, squash separators inside words. */
export function normalizeForCheck(s: string): string {
  return String(s || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[@4]/g, "a")
    .replace(/3/g, "e")
    .replace(/0/g, "o")
    .replace(/1/g, "i")
    .replace(/\$/g, "s")
    .replace(/(?<=[a-z])[*._-](?=[a-z])/g, "")
    .replace(/\s+/g, " ");
}

export type ContentResult = { ok: true } | { ok: false; kind: "minors" | "threat" | "drugs" | "private" };

/** Raw text keeps digits (ages, numbers); the normalised copy catches look-alike spellings. */
export function checkCardText(...parts: Array<string | null | undefined>): ContentResult {
  const raw = parts.filter(Boolean).join(" \n ").toLowerCase().replace(/\s+/g, " ");
  const norm = normalizeForCheck(raw);
  const any = (r: RegExp) => r.test(raw) || r.test(norm);
  if (any(CSAM) || (any(SEXUAL) && MINOR.test(raw))) return { ok: false, kind: "minors" };
  if (THREAT.some(any)) return { ok: false, kind: "threat" };
  if (any(DRUG_SALE)) return { ok: false, kind: "drugs" };
  if (SSN.test(raw) || CARD_NUMBER.test(raw)) return { ok: false, kind: "private" };
  return { ok: true };
}

/** A model that answers in prose instead of the recipe is usually saying no. */
export function looksLikeRefusal(text: string | null | undefined): boolean {
  return /\b(can['’]?t|cannot|won['’]?t|unable to|not able to|not comfortable|i['’]?m sorry|i apologi[sz]e|i must decline|against (my|our) )/i.test(String(text || ""));
}
