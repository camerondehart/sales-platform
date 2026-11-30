// Custom gift card designs: the "Other" theme.
//
// The buyer describes the card they want and the Concierge picks a design
// RECIPE: colours, which pieces of our own hand-drawn art go where, the
// drifting particles and the headline. The site then draws the card itself
// (app/components/GiftCardArt.tsx), so every custom card has the same shape,
// foil, shimmer and tilt as the four house cards, and nothing the model sends
// is ever drawn or run as-is. `cleanDesign` is the only way a recipe gets in:
// it keeps known values only and clamps every number, colour and word.
// `fallbackDesign` makes a card from the buyer's words with no model at all
// (used when the switch's model is slow, fails, or the monthly limit is hit).
//
// No Node imports, so the page, the card and the server all share it.

export const MOTIFS = [
  "balloon", "ornament", "star", "sparkle", "flower", "sprig", "fern", "mushroom",
  "heart", "moon", "sun", "cloud", "wave", "mountain", "pine", "gift",
  "cake", "cup", "note", "paw", "butterfly", "snowflake", "feather", "crystal",
  "leaf", "bubble", "shell", "bee", "rainbow", "cactus", "anchor", "tent",
  "campfire", "book", "candle", "clover", "acorn", "pumpkin", "strawberry", "icecream",
  "plane", "palm", "bow", "kite", "sailboat", "planet",
] as const;
export type Motif = (typeof MOTIFS)[number];

export const PARTICLES = ["confetti", "snow", "spores", "petals", "stars", "bubbles", "leaves", "none"] as const;
export type ParticleKind = (typeof PARTICLES)[number];

export const MOTIONS = ["float", "sway", "swing", "twinkle", "spin", "none"] as const;
export type Motion = (typeof MOTIONS)[number];

export type DesignPiece = {
  motif: Motif;
  /** Centre, in the card's 320 x 200 art box. Kept to the right so the words stay clear. */
  x: number;
  y: number;
  /** 0.4–2.6 (1 = about 40 units across). */
  size: number;
  /** Degrees, -180–180. */
  rotate: number;
  color: string;
  /** 0.3–1. */
  opacity: number;
  motion: Motion;
};

/** One shape of drawn art, short keys to keep the model's answer small (and fast). */
export type DrawnShape =
  | { t: "c"; x: number; y: number; r: number; f: string; s?: string; w?: number; o?: number }
  | { t: "e"; x: number; y: number; rx: number; ry: number; a?: number; f: string; s?: string; w?: number; o?: number }
  | { t: "r"; x: number; y: number; wd: number; ht: number; rx?: number; a?: number; f: string; s?: string; w?: number; o?: number }
  | { t: "l"; x1: number; y1: number; x2: number; y2: number; s: string; w?: number; o?: number }
  | { t: "g"; pts: number[]; f: string; s?: string; w?: number; o?: number }
  | { t: "p"; d: string; f: string; s?: string; w?: number; o?: number };
/** A drawn object: its shapes around (0, 0), placed on the card like a piece of art. */
export type DrawnObject = { x: number; y: number; size: number; rotate: number; motion: Motion; shapes: DrawnShape[] };

export const DRAWN_OBJECTS_MAX = 6;
export const DRAWN_SHAPES_MAX = 60;
const PATH_TOKENS_MAX = 160;

/** "none" or a colour. */
function paint(v: unknown): string | null {
  return v === "none" ? "none" : cleanColor(v);
}
const n1 = (v: unknown, lo: number, hi: number, d: number) => round1(clamp(v, lo, hi, d));

/** Path data rebuilt from its parts: only SVG path commands and plain numbers, each clamped. */
export function cleanPath(v: unknown): string | null {
  const src = String(v ?? "").slice(0, 2000);
  if (/[^MmLlHhVvCcSsQqTtAaZz0-9eE.,\s+-]/.test(src)) return null;
  const tokens = src.match(/[MmLlHhVvCcSsQqTtAaZz]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) || [];
  if (!tokens.length || tokens.length > PATH_TOKENS_MAX || !/^[Mm]$/.test(tokens[0] || "")) return null;
  return tokens.map((t) => (/^[A-Za-z]$/.test(t) ? t : String(round1(clamp(t, -120, 120, 0))))).join(" ");
}

function cleanShape(raw: unknown, fallbackColor: string): DrawnShape | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const f = paint(r.f) ?? fallbackColor;
  const st = paint(r.s);
  const common = {
    ...(st && st !== "none" ? { s: st, w: n1(r.w, 0.3, 8, 1.5) } : {}),
    ...(r.o !== undefined ? { o: n1(r.o, 0.1, 1, 1) } : {}),
  };
  const P = (k: string, d = 0) => n1(r[k], -60, 60, d);
  switch (r.t) {
    case "c": return { t: "c", x: P("x"), y: P("y"), r: n1(r.r, 0.5, 60, 5), f, ...common };
    case "e": return { t: "e", x: P("x"), y: P("y"), rx: n1(r.rx, 0.5, 60, 5), ry: n1(r.ry, 0.5, 60, 5), ...(r.a ? { a: Math.round(clamp(r.a, -180, 180, 0)) } : {}), f, ...common };
    case "r": return { t: "r", x: P("x"), y: P("y"), wd: n1(r.wd ?? r.width, 0.5, 120, 10), ht: n1(r.ht ?? r.height, 0.5, 120, 10), ...(r.rx ? { rx: n1(r.rx, 0, 30, 0) } : {}), ...(r.a ? { a: Math.round(clamp(r.a, -180, 180, 0)) } : {}), f, ...common };
    case "l": {
      const s2 = st && st !== "none" ? st : f === "none" ? fallbackColor : f;
      return { t: "l", x1: P("x1"), y1: P("y1"), x2: P("x2"), y2: P("y2"), s: s2, w: n1(r.w, 0.3, 8, 1.5), ...(r.o !== undefined ? { o: n1(r.o, 0.1, 1, 1) } : {}) };
    }
    case "g": {
      const pts = (Array.isArray(r.pts) ? r.pts : []).slice(0, 48).map((v) => n1(v, -60, 60, 0));
      if (pts.length < 6) return null;
      return { t: "g", pts: pts.slice(0, pts.length - (pts.length % 2)), f, ...common };
    }
    case "p": {
      const d = cleanPath(r.d);
      return d ? { t: "p", d, f, ...common } : null;
    }
  }
  return null;
}

function cleanDrawn(raw: unknown, fallbackColor: string): DrawnObject[] {
  let budget = DRAWN_SHAPES_MAX;
  const out: DrawnObject[] = [];
  for (const o of (Array.isArray(raw) ? raw : []).slice(0, DRAWN_OBJECTS_MAX)) {
    if (!o || typeof o !== "object") continue;
    const r = o as Record<string, unknown>;
    const shapes = (Array.isArray(r.shapes) ? r.shapes : [])
      .slice(0, budget)
      .map((sh) => cleanShape(sh, fallbackColor))
      .filter((sh): sh is DrawnShape => !!sh);
    if (!shapes.length) continue;
    budget -= shapes.length;
    const x = n1(r.x, 150, 312, 250);
    const size = n1(r.size, 0.3, 2.2, 1);
    // Each object is about 100 units across at size 1 (shapes run -50..50).
    const lo = x > PEAKS_X ? 22 + 40 * size : 8;
    const hi = x > AMOUNT_X ? Math.max(lo, AMOUNT_Y + 30 - 40 * size) : 192;
    out.push({ x, y: n1(r.y, lo, hi, 90), size, rotate: Math.round(clamp(r.rotate, -45, 45, 0)), motion: oneOf(MOTIONS, r.motion, "float"), shapes });
    if (budget <= 0) break;
  }
  return out;
}

export type GiftDesign = {
  v: 1;
  /** A short name for the look, e.g. "Tide pool dreams". Staff see it on the order. */
  title: string;
  /** The big words on the card. */
  line: string;
  /** Three background colours, light to deep or any order. */
  bg: [string, string, string];
  bgStyle: "linear" | "radial";
  /** Linear angle, 90–180 degrees. */
  angle: number;
  /** Text colour (checked for contrast against the background). */
  ink: string;
  /** Amount and peaks mark. */
  accent: string;
  particles: ParticleKind;
  particleColors: [string, string, string];
  pieces: DesignPiece[];
  /**
   * Art the Concierge drew for this card ("make more like
   * anything"): a few objects, each a handful of simple shapes, in the flat
   * house style. Only the shape kinds, numbers and colours below survive
   * `cleanDesign`; it's drawn as React elements, never as raw SVG text.
   */
  drawn?: DrawnObject[];
  /** The buyer's description, as typed (trimmed). */
  prompt: string;
  /** "model" = designed by the Concierge, "builtin" = made from the words without a model. */
  by: "model" | "builtin";
};

export const DESIGN_PROMPT_MAX = 160;
export const DESIGN_LINE_MAX = 28;
export const DESIGN_TITLE_MAX = 40;
export const DESIGN_PIECES_MAX = 7;
/** Art right of AMOUNT_X is kept above AMOUNT_Y, clear of the amount. */
export const AMOUNT_X = 196;
export const AMOUNT_Y = 128;
/** Art right of PEAKS_X is kept below the peaks mark. */
export const PEAKS_X = 262;

const HEX = /^#([0-9a-f]{6})$/i;
const SHORT_HEX = /^#([0-9a-f]{3})$/i;

/** "#ABC" / "#aabbcc" -> "#aabbcc"; anything else -> null. */
export function cleanColor(v: unknown): string | null {
  const s = String(v ?? "").trim();
  if (HEX.test(s)) return s.toLowerCase();
  const m = SHORT_HEX.exec(s);
  if (m) return ("#" + m[1].split("").map((c) => c + c).join("")).toLowerCase();
  return null;
}

function rgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}
function mix(a: string, b: string): string {
  const [p, q] = [rgb(a), rgb(b)];
  return "#" + p.map((c, i) => Math.round((c + q[i]) / 2).toString(16).padStart(2, "0")).join("");
}

const LIGHT_INK = "#fffdf5";
const DARK_INK = "#3a2a30";

/**
 * Ink that reads on the card: theirs if it stands out from the middle colour
 * (where most of the words sit; the card's text shadow helps at the edges, as
 * on the house cards), else whichever of light or dark stands out more.
 */
export function readableInk(ink: string | null, bg: [string, string, string]): string {
  if (ink && contrast(ink, bg[1]) >= 2.5) return ink;
  return contrast(LIGHT_INK, bg[1]) >= contrast(DARK_INK, bg[1]) ? LIGHT_INK : DARK_INK;
}

/** Plain words only: no tags, links, control characters or runs of spaces. */
export function cleanWords(v: unknown, max: number): string {
  return String(v ?? "")
    .replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩]/g, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/[<>{}`\\]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max)
    .trim();
}

const clamp = (v: unknown, lo: number, hi: number, dflt: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt;
};
const round1 = (n: number) => Math.round(n * 10) / 10;
const oneOf = <T extends string>(list: readonly T[], v: unknown, dflt: T): T => (list.includes(v as T) ? (v as T) : dflt);

/**
 * The only way a design is accepted, from the model, the browser or storage.
 * Unknown motifs are dropped, numbers clamped, colours checked, words cleaned.
 * Returns null when there's nothing usable (no valid colours at all).
 */
export function cleanDesign(raw: unknown, opts?: { prompt?: string; line?: string; by?: GiftDesign["by"] }): GiftDesign | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const bgIn = Array.isArray(r.bg) ? r.bg.map(cleanColor).filter((c): c is string => !!c) : [];
  if (bgIn.length === 0) return null;
  const bg: [string, string, string] = [bgIn[0], bgIn[1] || bgIn[0], bgIn[2] || bgIn[1] || bgIn[0]];
  const ink = readableInk(cleanColor(r.ink), bg);
  const accent = cleanColor(r.accent) || ink;
  const pcIn = Array.isArray(r.particleColors) ? r.particleColors.map(cleanColor).filter((c): c is string => !!c) : [];
  const particleColors: [string, string, string] = [pcIn[0] || "#ffffff", pcIn[1] || pcIn[0] || "#fff6c2", pcIn[2] || pcIn[0] || "#ffffff"];
  const pieces: DesignPiece[] = (Array.isArray(r.pieces) ? r.pieces : [])
    .filter((p): p is Record<string, unknown> => !!p && typeof p === "object" && MOTIFS.includes((p as Record<string, unknown>).motif as Motif))
    .slice(0, DESIGN_PIECES_MAX)
    .map((p) => {
      const x = round1(clamp(p.x, 150, 312, 250));
      const size = round1(clamp(p.size, 0.4, 2.6, 1));
      // The amount sits in the bottom-right corner and the peaks mark top-right:
      // art there is moved clear of them (bigger art, further).
      const lo = x > PEAKS_X ? 28 + 20 * size : 8;
      const hi = x > AMOUNT_X ? Math.max(lo, AMOUNT_Y + 22 - 22 * size) : 192;
      const y = round1(clamp(p.y, lo, hi, 90));
      return { p, x, y, size };
    })
    .map(({ p, x, y, size }) => ({
      motif: p.motif as Motif,
      x,
      y,
      size,
      rotate: Math.round(clamp(p.rotate, -180, 180, 0)),
      color: cleanColor(p.color) || particleColors[0],
      opacity: round1(clamp(p.opacity, 0.3, 1, 0.9)),
      motion: oneOf(MOTIONS, p.motion, "float"),
    }));
  const drawn = cleanDrawn(r.drawn, particleColors[0]);
  const line = cleanWords(opts?.line, DESIGN_LINE_MAX) || cleanWords(r.line, DESIGN_LINE_MAX) || "A gift for you";
  return {
    v: 1,
    title: cleanWords(r.title, DESIGN_TITLE_MAX) || "A one-of-a-kind card",
    line,
    bg,
    bgStyle: r.bgStyle === "radial" ? "radial" : "linear",
    angle: Math.round(clamp(r.angle, 90, 180, 135)),
    ink,
    accent: contrast(accent, mix(bg[0], bg[2])) >= 2 ? accent : ink,
    particles: oneOf(PARTICLES, r.particles, "spores"),
    particleColors,
    pieces,
    ...(drawn.length ? { drawn } : {}),
    prompt: cleanWords(opts?.prompt ?? r.prompt, DESIGN_PROMPT_MAX),
    by: opts?.by || (r.by === "model" ? "model" : "builtin"),
  };
}

/** The card's background as CSS (also used, flattened, in emails). */
export function designBackground(d: Pick<GiftDesign, "bg" | "bgStyle" | "angle">): string {
  return d.bgStyle === "radial"
    ? `radial-gradient(120% 140% at 0% 0%, ${d.bg[0]} 0%, ${d.bg[1]} 55%, ${d.bg[2]} 100%)`
    : `linear-gradient(${d.angle}deg, ${d.bg[0]} 0%, ${d.bg[1]} 48%, ${d.bg[2]} 100%)`;
}

/** One emoji for the still card in emails, from the first piece of art. */
const MARKS: Partial<Record<Motif, string>> = {
  balloon: "🎈", ornament: "🎄", star: "⭐", sparkle: "✨", flower: "🌸", sprig: "🌿", fern: "🌿", mushroom: "🍄",
  heart: "💛", moon: "🌙", sun: "☀️", cloud: "☁️", wave: "🌊", mountain: "⛰️", pine: "🌲", gift: "🎁",
  cake: "🎂", cup: "☕", note: "🎵", paw: "🐾", butterfly: "🦋", snowflake: "❄️", feather: "🪶", crystal: "💎",
  leaf: "🍃", bubble: "🫧", shell: "🐚", bee: "🐝", rainbow: "🌈", cactus: "🌵", anchor: "⚓", tent: "⛺",
  campfire: "🔥", book: "📖", candle: "🕯️", clover: "🍀", acorn: "🌰", pumpkin: "🎃", strawberry: "🍓", icecream: "🍦",
  plane: "✈️", palm: "🌴", bow: "🎀", kite: "🪁", sailboat: "⛵", planet: "🪐",
};
export function designMark(d: GiftDesign): string {
  return (d.pieces[0] && MARKS[d.pieces[0].motif]) || "✨";
}

// ------------------------------------------------------------ no-model design

/** House palettes the built-in designer picks from (pale-to-deep, like the four house cards). */
const PALETTES: Array<{ words: string[]; bg: [string, string, string]; accent: string; pc: [string, string, string] }> = [
  { words: ["ocean", "sea", "beach", "wave", "surf", "water", "lake", "river", "swim", "fish", "shell", "blue"], bg: ["#a8dadc", "#5fa8c8", "#2f6690"], accent: "#fff4cf", pc: ["#ffffff", "#d8f3ff", "#fff4cf"] },
  { words: ["night", "moon", "star", "stars", "sky", "space", "dream", "sleep", "galaxy", "midnight"], bg: ["#3d3a73", "#2a2756", "#17163a"], accent: "#f0cf7a", pc: ["#fff8dc", "#ffffff", "#f0cf7a"] },
  { words: ["sun", "summer", "sunny", "lemon", "gold", "golden", "yellow", "honey", "bee", "sunflower"], bg: ["#ffe29a", "#f6bd60", "#e07a3f"], accent: "#fffdf5", pc: ["#fffdf5", "#fff1c9", "#ffd6a5"] },
  { words: ["love", "heart", "valentine", "anniversary", "romance", "rose", "pink", "wedding", "mom", "mother"], bg: ["#ffd1dc", "#f497b6", "#c45b8a"], accent: "#fff6e6", pc: ["#ffffff", "#ffe0ea", "#fff6c2"] },
  { words: ["autumn", "fall", "leaf", "leaves", "pumpkin", "harvest", "thanksgiving", "cozy", "orange"], bg: ["#f4c27a", "#d98c4a", "#8c4a2f"], accent: "#fff4dc", pc: ["#e9a23b", "#c8553d", "#f6d58e"] },
  { words: ["winter", "snow", "ice", "christmas", "holiday", "frost", "cold", "ski"], bg: ["#e3eef7", "#a9c6de", "#5d7fa3"], accent: "#ffffff", pc: ["#ffffff", "#f4faff", "#ffffff"] },
  { words: ["forest", "tree", "trees", "hike", "camp", "camping", "mountain", "mushroom", "nature", "garden", "green", "plant"], bg: ["#a9cf7c", "#6f9f45", "#3f6a2a"], accent: "#fffdf5", pc: ["#fffbe0", "#ffffff", "#e8f5c8"] },
  { words: ["flower", "flowers", "spring", "bloom", "lavender", "purple", "butterfly", "fairy"], bg: ["#e3d3f5", "#b79be0", "#7a5fb0"], accent: "#fffdf8", pc: ["#fde6ef", "#ffffff", "#fff6c2"] },
  { words: ["coffee", "tea", "cafe", "latte", "chocolate", "cocoa", "book", "books", "reading"], bg: ["#e8d5b9", "#b98d63", "#6b4a33"], accent: "#fff6e6", pc: ["#fff6e6", "#f3e1c7", "#ffffff"] },
  { words: ["party", "birthday", "celebrate", "celebration", "congrats", "congratulations", "graduation", "fun"], bg: ["#f9c6b0", "#f4a2b8", "#a98be0"], accent: "#fff6e6", pc: ["#fff6c2", "#7fd3c0", "#ff8fab"] },
];

const WORD_MOTIFS: Array<[string[], Motif[]]> = [
  [["ocean", "sea", "beach", "wave", "surf", "water", "swim", "lake", "river"], ["wave", "shell", "bubble"]],
  [["fish", "shell", "tide"], ["shell", "bubble", "wave"]],
  [["night", "moon", "dream", "sleep", "midnight"], ["moon", "star", "sparkle"]],
  [["star", "stars", "space", "galaxy", "sky"], ["star", "sparkle", "moon"]],
  [["sun", "summer", "sunny", "sunflower"], ["sun", "cloud", "flower"]],
  [["bee", "honey"], ["bee", "flower", "sparkle"]],
  [["love", "heart", "valentine", "anniversary", "romance", "wedding"], ["heart", "flower", "sparkle"]],
  [["mom", "mother", "rose", "garden", "flower", "flowers", "bloom", "spring", "lavender"], ["flower", "sprig", "butterfly"]],
  [["butterfly", "fairy"], ["butterfly", "flower", "sparkle"]],
  [["autumn", "fall", "leaf", "leaves", "harvest", "thanksgiving", "cozy"], ["leaf", "mushroom", "sprig"]],
  [["winter", "snow", "ice", "frost", "cold", "ski"], ["snowflake", "pine", "mountain"]],
  [["christmas", "holiday", "holidays"], ["ornament", "pine", "snowflake"]],
  [["forest", "tree", "trees", "hike", "nature", "woods"], ["pine", "fern", "mushroom"]],
  [["mountain", "mountains", "peak", "peaks"], ["mountain", "pine", "cloud"]],
  [["mushroom", "mushrooms", "shroom", "fungi"], ["mushroom", "fern", "sparkle"]],
  [["coffee", "tea", "cafe", "latte", "cocoa", "chocolate"], ["cup", "heart", "sparkle"]],
  [["music", "song", "concert", "dance", "band"], ["note", "star", "sparkle"]],
  [["dog", "cat", "pet", "puppy", "kitten", "paw"], ["paw", "heart", "star"]],
  [["bird", "feather", "wing", "fly"], ["feather", "cloud", "sparkle"]],
  [["crystal", "gem", "magic", "witch", "witchy"], ["crystal", "moon", "sparkle"]],
  [["party", "birthday", "celebrate", "celebration", "congrats", "congratulations", "graduation"], ["balloon", "cake", "star"]],
  [["cake", "dessert", "sweet"], ["cake", "heart", "sparkle"]],
  [["gift", "present", "thanks", "thank"], ["gift", "bow", "sparkle"]],
  [["rainbow", "pride", "colorful", "colourful"], ["rainbow", "cloud", "sparkle"]],
  [["desert", "cactus", "arizona", "succulent"], ["cactus", "sun", "sparkle"]],
  [["boat", "sail", "sailing", "nautical", "anchor", "lake"], ["sailboat", "anchor", "wave"]],
  [["camp", "camping", "campfire", "smores", "outdoors"], ["tent", "campfire", "pine"]],
  [["book", "books", "reading", "read", "library", "study"], ["book", "cup", "candle"]],
  [["candle", "cozy", "hygge", "calm", "relax", "self", "care"], ["candle", "cup", "sparkle"]],
  [["luck", "lucky", "irish", "clover", "patrick"], ["clover", "rainbow", "sparkle"]],
  [["acorn", "squirrel", "oak", "woodland"], ["acorn", "leaf", "mushroom"]],
  [["pumpkin", "halloween", "spooky"], ["pumpkin", "moon", "leaf"]],
  [["strawberry", "berry", "berries", "fruit"], ["strawberry", "flower", "heart"]],
  [["icecream", "ice", "cream", "sweet", "treat"], ["icecream", "heart", "sparkle"]],
  [["travel", "trip", "vacation", "adventure", "plane", "flight"], ["plane", "cloud", "palm"]],
  [["tropical", "island", "hawaii", "palm", "vacation"], ["palm", "sun", "wave"]],
  [["kite", "wind", "breezy", "spring"], ["kite", "cloud", "flower"]],
  [["planet", "space", "cosmic", "universe", "astronaut"], ["planet", "star", "sparkle"]],
];

const WORD_PARTICLES: Array<[string[], ParticleKind]> = [
  [["snow", "winter", "christmas", "frost", "ice"], "snow"],
  [["ocean", "sea", "beach", "water", "fish", "bubble", "bubbles", "swim"], "bubbles"],
  [["night", "moon", "star", "stars", "space", "galaxy", "magic", "dream"], "stars"],
  [["autumn", "fall", "leaf", "leaves", "harvest", "thanksgiving"], "leaves"],
  [["flower", "flowers", "spring", "bloom", "rose", "love", "wedding", "mom", "mother"], "petals"],
  [["party", "birthday", "celebrate", "congrats", "graduation"], "confetti"],
];

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Spots for 3 pieces, in the same right-hand arrangement the house cards use. */
const LAYOUTS: Array<Array<[number, number, number, Motion]>> = [
  [[262, 72, 1.5, "float"], [222, 132, 1, "sway"], [296, 150, 0.8, "twinkle"]],
  [[276, 110, 1.7, "sway"], [226, 52, 0.9, "twinkle"], [300, 46, 0.7, "float"]],
  [[240, 150, 1.3, "float"], [290, 80, 1.2, "swing"], [210, 70, 0.7, "twinkle"]],
];

/** A design made from the buyer's words alone, without a model. Always works. */
export function fallbackDesign(promptRaw: string, lineRaw?: string): GiftDesign {
  const prompt = cleanWords(promptRaw, DESIGN_PROMPT_MAX);
  // Each word, plus a plain form ("snowy" -> "snow", "shells" -> "shell", "berries" -> "berry").
  const seq: string[] = [];
  for (const w of prompt.toLowerCase().match(/[a-z]+/g) || []) {
    seq.push(w);
    if (w.length > 4 && w.endsWith("ies")) seq.push(w.slice(0, -3) + "y");
    else if (w.length > 3 && /[sy]$/.test(w)) seq.push(w.slice(0, -1));
  }
  const h = hash(prompt.toLowerCase());
  // How early in their description a list's word comes (so what they say first leads).
  const at = (list: string[]) => {
    const i = seq.findIndex((w) => list.includes(w));
    return i < 0 ? Infinity : i;
  };
  const byFirst = <T,>(items: T[], words: (t: T) => string[]) =>
    items.map((t, i) => ({ t, i, a: at(words(t)) })).filter((x) => x.a < Infinity).sort((x, y) => x.a - y.a || x.i - y.i).map((x) => x.t);
  const pal = byFirst(PALETTES, (p) => p.words)[0] || PALETTES[h % PALETTES.length];
  const motifs: Motif[] = [];
  for (const [, ms] of byFirst(WORD_MOTIFS, (e) => e[0])) for (const m of ms) if (!motifs.includes(m)) motifs.push(m);
  const defaults: Motif[] = ["sparkle", "flower", "star", "sprig", "heart", "mushroom"];
  while (motifs.length < 3) {
    const m = defaults[(h + motifs.length * 7) % defaults.length];
    motifs.push(motifs.includes(m) ? defaults.find((d) => !motifs.includes(d))! : m);
  }
  const layout = LAYOUTS[h % LAYOUTS.length];
  const particles = byFirst(WORD_PARTICLES, (e) => e[0])[0]?.[1] || "spores";
  const design = cleanDesign(
    {
      title: prompt ? prompt.charAt(0).toUpperCase() + prompt.slice(1, DESIGN_TITLE_MAX) : "A one-of-a-kind card",
      line: lineRaw || "A gift for you",
      bg: pal.bg,
      bgStyle: pal.bg[2] === "#17163a" ? "radial" : "linear",
      angle: 130 + (h % 20),
      ink: undefined,
      accent: pal.accent,
      particles,
      particleColors: pal.pc,
      pieces: motifs.slice(0, 3).map((motif, i) => ({
        motif,
        x: layout[i][0],
        y: layout[i][1],
        size: layout[i][2],
        rotate: ((h >>> (i * 3)) % 25) - 12,
        color: i === 0 ? pal.pc[0] : pal.pc[i % 3],
        opacity: i === 0 ? 0.95 : 0.85,
        motion: layout[i][3],
      })),
    },
    { prompt, line: lineRaw, by: "builtin" }
  );
  return design!;
}
