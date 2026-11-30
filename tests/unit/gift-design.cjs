// Custom gift card designs (lib/giftDesign.ts): only known art, safe colours,
// readable ink, clean words, and a built-in design from the buyer's words.
// Run: node tests/unit/gift-design.cjs
const path = require("path"), fs = require("fs");
const repo = path.resolve(__dirname, "../..");
const ts = require(path.join(repo, "node_modules/typescript"));
const js = ts.transpileModule(fs.readFileSync(path.join(repo, "lib/giftDesign.ts"), "utf8"), { compilerOptions: { module: 1, target: 7 } }).outputText;
const mod = { exports: {} };
new Function("module", "exports", "require", js)(mod, mod.exports, require);
const g = mod.exports;
let pass = 0, fail = 0;
const check = (name, ok, d) => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : "  -> " + JSON.stringify(d)}`); };

check("art library has 40+ pieces", g.MOTIFS.length >= 40, g.MOTIFS.length);
check("colours: #abc and #AABBCC accepted, lower-cased", g.cleanColor("#ABC") === "#aabbcc" && g.cleanColor("#A8DADC") === "#a8dadc");
check("colours: names, rgb() and CSS tricks refused", ["red", "rgb(1,2,3)", "#12345", "#1234567", "url(x)", "#fff;}x{", "", null].every((c) => g.cleanColor(c) === null));
check("no colours at all: no design", g.cleanDesign({ bg: ["nope"] }) === null && g.cleanDesign(null) === null && g.cleanDesign("x") === null);
const d = g.cleanDesign({
  title: "<img src=x onerror=alert(1)>Sea", line: "Hi https://evil.example x‮", bg: ["#000000"], ink: "#000000", accent: "#000000",
  particles: "lasers", particleColors: [], angle: -5, bgStyle: "conic",
  pieces: Array.from({ length: 12 }, (_, i) => ({ motif: i === 0 ? "dragon" : "star", x: -999, y: 9999, size: 50, rotate: 720, color: "bad", opacity: 5, motion: "wobble" })),
});
check("one colour fills all three", d.bg.join() === "#000000,#000000,#000000", d.bg);
check("dark ink on a dark card turns light", d.ink === "#fffdf5", d.ink);
check("accent that can't be seen falls back to the ink", d.accent === d.ink, d.accent);
check("unknown particles -> spores, unknown style -> linear, angle clamped", d.particles === "spores" && d.bgStyle === "linear" && d.angle === 90, d);
check("unknown art dropped, at most 7 pieces", d.pieces.length === 7 && d.pieces.every((p) => p.motif === "star"), d.pieces.length);
const p = d.pieces[0];
check("piece numbers clamped (kept right of the words)", p.x === 150 && p.y === 192 && p.size === 2.6 && p.rotate === 180 && p.opacity === 1 && p.motion === "float" && p.color === "#ffffff", p);
check("art kept clear of the amount corner", g.cleanDesign({ bg: ["#2b4f86"], pieces: [{ motif: "shell", x: 260, y: 170, size: 1, color: "#fff" }, { motif: "shell", x: 170, y: 170, size: 1, color: "#fff" }] }).pieces.map((x) => x.y).join() === "128,170");
check("big art lifted further; art kept below the top-right logo", g.cleanDesign({ bg: ["#2b4f86"], pieces: [{ motif: "shell", x: 260, y: 170, size: 2, color: "#fff" }, { motif: "moon", x: 290, y: 10, size: 1, color: "#fff" }] }).pieces.map((x) => x.y).join() === "106,48");
check("words: tags, links and hidden characters removed", !/[<>]/.test(d.title) && d.title === "Sea" && d.line === "Hi x", [d.title, d.line]);
check("buyer's own words win and are cut to 28", g.cleanDesign({ bg: ["#ffffff"], line: "model" }, { line: "x".repeat(40) }).line.length === 28);
check("no words at all: A gift for you", g.cleanDesign({ bg: ["#ffffff"] }).line === "A gift for you");
check("a light card gets dark ink", g.cleanDesign({ bg: ["#fffdf5", "#ffffff", "#f4ead6"], ink: "#ffffff" }).ink === "#3a2a30");
check("good ink is kept", g.cleanDesign({ bg: ["#1f4d3a", "#2f6b4f", "#16382a"], ink: "#fff8e8" }).ink === "#fff8e8");
check("contrast maths: black on white is 21", Math.round(g.contrast("#000000", "#ffffff")) === 21);
const sea = g.fallbackDesign("A moonlit beach with seashells and waves");
check("built-in: beach words -> sea palette, waves/shells, bubbles", sea.by === "builtin" && sea.bg[0] === "#a8dadc" && sea.pieces.some((x) => x.motif === "wave") && sea.particles === "bubbles", sea);
const snow = g.fallbackDesign("snowy pine forest");
check("built-in: snow -> snowflakes, pines, snow", snow.pieces.some((x) => x.motif === "snowflake") && snow.particles === "snow", snow.pieces);
const camp = g.fallbackDesign("camping trip with smores", "Happy trails");
check("built-in: camping -> tent + campfire, their words on the card", camp.pieces.some((x) => x.motif === "tent") && camp.pieces.some((x) => x.motif === "campfire") && camp.line === "Happy trails", camp);
const odd = g.fallbackDesign("qwzx plmok");
check("built-in: words it doesn't know still make a full card", odd.pieces.length === 3 && new Set(odd.pieces.map((x) => x.motif)).size === 3 && g.cleanColor(odd.bg[0]), odd);
check("built-in: same words, same card", JSON.stringify(g.fallbackDesign("qwzx plmok")) === JSON.stringify(odd));
let allOk = true;
for (const w of ["", "a", "love", "night sky", "<script>", "ocean ".repeat(60), "🍄🌙", "birthday party", "coffee and books"]) {
  const x = g.fallbackDesign(w);
  const again = g.cleanDesign(x, { prompt: x.prompt, line: x.line, by: "builtin" });
  if (!x || x.pieces.length !== 3 || JSON.stringify(again) !== JSON.stringify(x) || x.prompt.length > g.DESIGN_PROMPT_MAX) { allOk = false; console.log(w, x); }
}
check("built-in designs always pass the cleaner unchanged", allOk);
check("every motif has an email mark", g.MOTIFS.every((m) => g.designMark({ pieces: [{ motif: m }] }) !== "✨" || m === "sparkle"));
check("background CSS uses only the cleaned colours", g.designBackground(sea) === "linear-gradient(" + sea.angle + "deg, #a8dadc 0%, #5fa8c8 48%, #2f6690 100%)", g.designBackground(sea));
// Drawn art: the Concierge draws the subject from simple shapes.
check("path: commands and numbers only, numbers clamped", g.cleanPath("M0 0 L10,10 C 5 5 999 -999 1e2 3 Z") === "M 0 0 L 10 10 C 5 5 120 -120 100 3 Z", g.cleanPath("M0 0 L10,10 C 5 5 999 -999 1e2 3 Z"));
check("path: anything else refused", [ "M0 0 <script>", "M0 0 url(x)", "javascript:alert(1)", "L10 10", "", "M" + " 1".repeat(200) ].every((d) => g.cleanPath(d) === null));
const art = g.cleanDesign({ bg: ["#2b4f86"], drawn: [
  { x: 999, y: -50, size: 9, rotate: 400, motion: "boom", shapes: [
    { t: "c", x: 0, y: 0, r: 400, f: "#FFE29A" }, { t: "e", x: 1, y: 2, rx: 3, ry: 4, a: 30, f: "none", s: "#000000", w: 40 },
    { t: "r", x: -5, y: -5, wd: 10, ht: 10, f: "red" }, { t: "l", x1: 0, y1: 0, x2: 10, y2: 10 }, { t: "g", pts: [1, 2, 3] },
    { t: "p", d: "M0 0 L 5 5 Z", f: "#ffffff", o: 0 }, { t: "image", href: "x" }, { t: "c", x: "1;}", y: 0, r: 2, f: "#fff" },
  ] },
  { x: 200, y: 100, size: 1, shapes: [] }, "junk",
] });
const o = art.drawn[0];
check("drawn object placed on the right, size clamped, unknown motion -> float", art.drawn.length === 1 && o.x === 312 && o.size === 2.2 && o.rotate === 45 && o.motion === "float", o);
check("drawn shapes: unknown kinds and short polygons dropped", o.shapes.map((x) => x.t).join() === "c,e,r,l,p,c", o.shapes.map((x) => x.t));
check("drawn shapes: numbers clamped", o.shapes[0].r === 60 && o.shapes[1].w === 8 && o.shapes[1].a === 30 && o.shapes[4].o === 0.1, o.shapes);
check("drawn shapes: bad colours fall back, 'none' allowed", o.shapes[0].f === "#ffe29a" && o.shapes[1].f === "none" && o.shapes[2].f === "#ffffff" && o.shapes[3].s === "#ffffff", o.shapes);
check("drawn shapes: junk numbers become 0", o.shapes[5].x === 0, o.shapes[5]);
const many = g.cleanDesign({ bg: ["#2b4f86"], drawn: Array.from({ length: 10 }, () => ({ x: 200, y: 100, size: 1, shapes: Array.from({ length: 30 }, () => ({ t: "c", x: 0, y: 0, r: 2, f: "#fff" })) })) });
check("drawn art capped (objects and total shapes)", many.drawn.length <= g.DRAWN_OBJECTS_MAX && many.drawn.reduce((n, x) => n + x.shapes.length, 0) <= g.DRAWN_SHAPES_MAX, many.drawn.length);
check("no drawn art: no drawn field", !("drawn" in g.cleanDesign({ bg: ["#fff"], drawn: [] })));
console.log(`${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
