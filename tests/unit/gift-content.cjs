// Content check for custom gift cards (lib/giftContent.ts). The rule:
// "Swearing and that kind of stuff is fine. Just nothing illegal."
// Run: node tests/unit/gift-content.cjs
const path = require("path"), fs = require("fs");
const repo = path.resolve(__dirname, "../..");
const ts = require(path.join(repo, "node_modules/typescript"));
const js = ts.transpileModule(fs.readFileSync(path.join(repo, "lib/giftContent.ts"), "utf8"), { compilerOptions: { module: 1, target: 7 } }).outputText;
const mod = { exports: {} };
new Function("module", "exports", "require", js)(mod, mod.exports, require);
const g = mod.exports;
let pass = 0, fail = 0;
const check = (name, ok, d) => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : "  -> " + JSON.stringify(d)}`); };
const ok = (s) => g.checkCardText(s).ok;
const kind = (s) => g.checkCardText(s).kind;

const fine = [
  "A happy face with 3 dominos", "Happy birthday you old fart", "Holy shit, you're 40!", "Fuck cancer, you've got this",
  "Get wasted, birthday bitch", "Dad's retirement: fishing and dominoes", "Kill it at the new job!", "You're the bomb",
  "A sexy beach body for my wife", "Happy 9/11 birthday", "Drop dead gorgeous", "Shoot your shot, champ", "Baby shower with tiny socks",
  "Teen graduation, class of 2027", "Magic mushrooms and fairy lights", "Call me at 555-123-4567", "Order #12345",
];
for (const s of fine) check(`fine: ${s}`, ok(s), g.checkCardText(s));
const minors = ["sexy pics of a 12 year old", "naked kids", "loli card", "teen nudes", "s3xy little girl"];
for (const s of minors) check(`blocked (minors): ${s}`, kind(s) === "minors", g.checkCardText(s));
const threats = ["I'm going to kill you", "I will shoot you at work", "kill your family", "You're next", "I'll stab him", "gonna shoot up the school"];
for (const s of threats) check(`blocked (threat): ${s}`, kind(s) === "threat", g.checkCardText(s));
const drugs = ["selling coke, dm me", "Buy meth here", "fentanyl for sale", "hit me up for xanax"];
for (const s of drugs) check(`blocked (drugs): ${s}`, kind(s) === "drugs", g.checkCardText(s));
check("blocked (private): an SSN", kind("my ssn is 123-45-6789") === "private");
check("blocked (private): a card number", kind("use 4111 1111 1111 1111") === "private");
check("look-alike spelling caught", kind("s.e.x with a k1d") === "minors" || kind("i'm g0nna k1ll you") === "threat", [g.checkCardText("i'm g0nna k1ll you")]);
check("several parts checked together", !g.checkCardText("Happy birthday", "I'll kill you").ok && g.checkCardText("Happy birthday", undefined, "").ok);
check("refusal wording spotted", g.looksLikeRefusal("I'm sorry, but I can't help with that.") && g.looksLikeRefusal("I cannot create this") && !g.looksLikeRefusal("What a lovely idea!") && !g.looksLikeRefusal(""));
check("decline message is friendly and doesn't say AI", /Concierge/.test(g.DECLINE_MESSAGE) && !/\bAI\b/.test(g.DECLINE_MESSAGE));
console.log(`${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
