// Switch profiles (lib/flagProfiles.ts): FLAG_PROFILE sets starting values only.
// Run: node tests/unit/flag-profiles.cjs
const path = require("path"), fs = require("fs");
const repo = path.resolve(__dirname, "../..");
const ts = require(path.join(repo, "node_modules/typescript"));
const load = (file, req) => {
  const js = ts.transpileModule(fs.readFileSync(path.join(repo, file), "utf8"), { compilerOptions: { module: 1, target: 7, esModuleInterop: true } }).outputText;
  const mod = { exports: {} };
  new Function("module", "exports", "require", js)(mod, mod.exports, req);
  return mod.exports;
};
const fp = load("lib/flagProfiles.ts", require);
const keys = [...fs.readFileSync(path.join(repo, "lib/flags.ts"), "utf8").match(/FLAG_KEYS = \[([\s\S]*?)\] as const/)[1].matchAll(/"([a-z_0-9]+)"/g)].map((m) => m[1]);
let pass = 0, fail = 0;
const check = (name, ok, d) => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : "  -> " + JSON.stringify(d)}`); };
const on = { production: true, preview: true, development: true };
const off = { production: false, preview: false, development: false };

delete process.env.FLAG_PROFILE;
check("no profile: built-in default (on)", fp.startingValue("gift_cards", "production", on) === true);
check("no profile: built-in default (off)", fp.startingValue("gift_cards", "production", off) === false);
process.env.FLAG_PROFILE = "nobody";
check("unknown profile: ignored", fp.activeProfileName() === "" && fp.startingValue("ai_assistant", "production", on) === true);
process.env.FLAG_PROFILE = " Morea ";
check("profile name trimmed, any case", fp.activeProfileName() === "morea");
check("morea: Concierge starts off", fp.startingValue("ai_assistant", "production", on) === false);
check("morea: card checkout starts on", fp.startingValue("card_payments", "production", off) === true);
check("morea: same value on stage and live", fp.startingValue("gift_cards", "preview", on) === false && fp.startingValue("gift_cards", "production", on) === false);
check("morea: unnamed switch keeps its default", fp.startingValue("versioned_catalog", "production", off) === false && fp.startingValue("versioned_catalog", "production", on) === true);
for (const [n, p] of Object.entries(fp.FLAG_PROFILES)) {
  const unknown = Object.keys(p.values).filter((k) => !keys.includes(k));
  check(`${n}: names only real switches`, unknown.length === 0, unknown);
  const missing = keys.filter((k) => !(k in p.values) && k !== "versioned_catalog");
  check(`${n}: decides every switch except shared storage`, missing.length === 0, missing);
}
console.log(`${fail ? "FAIL" : "ALL GREEN"}: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
