// Gift card rules (lib/giftCardRules.ts): the buyer's bonus, amounts, how much a balance covers.
// Run: node tests/unit/gift-cards.cjs
const path = require("path"), fs = require("fs");
const repo = path.resolve(__dirname, "../..");
const ts = require(path.join(repo, "node_modules/typescript"));
// lib/giftCardRules.ts imports ./periods (pure): load it the same way.
const load = (file) => {
  const js = ts.transpileModule(fs.readFileSync(path.join(repo, file), "utf8"), { compilerOptions: { module: 1, target: 7 } }).outputText;
  const m = { exports: {} };
  new Function("module", "exports", "require", js)(m, m.exports, (id) => (id === "./periods" ? load("lib/periods.ts") : id === "./brand" || id === "@/lib/brand" ? { brand: { timezone: "America/Los_Angeles", timezoneLabel: "Pacific" } } : require(id)));
  return m.exports;
};
const g = load("lib/giftCardRules.ts");
let pass = 0, fail = 0;
const check = (name, ok, d) => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : "  -> " + JSON.stringify(d)}`); };

const rule = g.DEFAULT_GIFT_BONUS;
check("default rule is $5 per $50, up to $20", rule.enabled && rule.per === 5 && rule.step === 50 && rule.max === 20, rule);
check("$50 card: $5 bonus", g.giftBonusFor(50, rule) === 5);
check("$25 card: no bonus", g.giftBonusFor(25, rule) === 0);
check("$75 card: $5 (full $50s only)", g.giftBonusFor(75, rule) === 5);
check("$100 card: $10", g.giftBonusFor(100, rule) === 10);
check("$200 card: $20", g.giftBonusFor(200, rule) === 20);
check("$300 card: capped at $20", g.giftBonusFor(300, rule) === 20, g.giftBonusFor(300, rule));
check("presets go up to $500", g.GIFT_AMOUNTS[g.GIFT_AMOUNTS.length - 1] === 500 && g.GIFT_MAX === 1000);
check("$500 card: capped at $20", g.giftBonusFor(500, rule) === 20);
check("no max set: not capped", g.giftBonusFor(500, { enabled: true, per: 5, step: 50 }) === 50);
check("bonus off: nothing", g.giftBonusFor(200, { ...rule, enabled: false }) === 0);
check("no rule: nothing", g.giftBonusFor(200, null) === 0);
check("$10 per $100 rule: $150 -> $10", g.giftBonusFor(150, { enabled: true, per: 10, step: 100 }) === 10);
check("amounts: $10-$1000 whole dollars", g.validGiftAmount(10) === 10 && g.validGiftAmount(500) === 500 && g.validGiftAmount(1000) === 1000 && g.validGiftAmount(9) === null && g.validGiftAmount(1001) === null && g.validGiftAmount(50.5) === null && g.validGiftAmount("x") === null);
check("balance covers up to the order", g.giftApplies(100, 50) === 50 && g.giftApplies(30, 50) === 30 && g.giftApplies(0, 50) === 0 && g.giftApplies(20, 0) === 0);
check("balance rounds to cents", g.giftApplies(10.004, 99) === 10);
check("unknown occasion falls back to Just because", g.occasionOf("nope") === "just-because" && g.occasionOf("birthday") === "birthday");
check("money: $50 and $12.50", g.giftMoney(50) === "$50" && g.giftMoney(12.5) === "$12.50");
check("order line: gift card only", g.giftLineLabel(40, 0) === "Gift card" && g.giftLineLabel(40) === "Gift card");
check("order line: all from account credit", g.giftLineLabel(40, 40) === "Account credit");
check("order line: both", g.giftLineLabel(40, 15) === "Gift card & credit");
// Scheduled send
{
  const now = Date.UTC(2026, 11, 5, 18, 0); // Dec 5, 10:00 AM Pacific
  const xmas = g.validSendAt("2026-12-25T09:00", now);
  check("schedule: Dec 25 9 AM Pacific = 17:00 UTC", xmas.ok && xmas.at === Date.UTC(2026, 11, 25, 17, 0), xmas);
  check("schedule: summer time handled (Jul 4 9 AM = 16:00 UTC)", g.validSendAt("2027-07-04T09:00", now).at === Date.UTC(2027, 6, 4, 16, 0));
  check("schedule: earlier today refused", !g.validSendAt("2026-12-05T09:00", now).ok);
  check("schedule: more than a year out refused", !g.validSendAt("2027-12-25T09:00", now).ok);
  check("schedule: junk refused", !g.validSendAt("soon", now).ok && !g.validSendAt("", now).ok);
  check("schedule: label in Pacific", g.giftSendLabel(Date.UTC(2026, 11, 25, 17, 0)) === "Fri, Dec 25 at 9:00 AM", g.giftSendLabel(Date.UTC(2026, 11, 25, 17, 0)));
  check("schedule: times 7 AM to 9 PM, default 9 AM offered", g.GIFT_SEND_TIMES[0] === "07:00" && g.GIFT_SEND_TIMES.at(-1) === "21:00" && g.GIFT_SEND_TIMES.includes(g.GIFT_SEND_DEFAULT_TIME));
}
console.log(`${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
