// Pay by card / Apple Pay (lib/cardPay.ts): who can pay by card, and the Stripe webhook signature.
// Run: node tests/unit/card-pay.cjs
const path = require("path"), fs = require("fs"), crypto = require("crypto");
const repo = path.resolve(__dirname, "../..");
const ts = require(path.join(repo, "node_modules/typescript"));
const js = ts.transpileModule(fs.readFileSync(path.join(repo, "lib/cardPay.ts"), "utf8"), { compilerOptions: { module: 1, target: 7, esModuleInterop: true } }).outputText;
const mod = { exports: {} };
new Function("module", "exports", "require", js)(mod, mod.exports, require);
const { cardEligible, verifyStripeSignature, toCents } = mod.exports;

let pass = 0, fail = 0;
const check = (name, ok, d) => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : "  -> " + JSON.stringify(d)}`); };

const products = [
  { id: "pub", visibility: "external" },
  { id: "both", visibility: "both" },
  { id: "mem", visibility: "internal" },
  { id: "legacy-retail", retail: true },
  { id: "legacy-member" },
];
const order = (o = {}) => ({ status: "pending", total: 40, isInquiry: false, paymentMethod: "invoice", shippingMethod: "ship", items: [{ productId: "pub" }], ...o });

check("public-shop product: card ok", cardEligible(order(), products));
check("product in both shops: card ok", cardEligible(order({ items: [{ productId: "both" }, { productId: "pub" }] }), products));
check("legacy retail flag counts as public", cardEligible(order({ items: [{ productId: "legacy-retail" }] }), products));
check("members-only product: no card", !cardEligible(order({ items: [{ productId: "mem" }] }), products));
check("one members-only item in a mixed cart: no card", !cardEligible(order({ items: [{ productId: "pub" }, { productId: "mem" }] }), products));
check("legacy product with no visibility is members-only: no card", !cardEligible(order({ items: [{ productId: "legacy-member" }] }), products));
check("product no longer in the catalog: no card", !cardEligible(order({ items: [{ productId: "gone" }] }), products));
check("gift card purchase: card ok", cardEligible(order({ giftCardOrder: true, items: [{ productId: "gift-card" }] }), []));
check("already paid: no card", !cardEligible(order({ status: "paid" }), products));
check("cancelled: no card", !cardEligible(order({ status: "cancelled" }), products));
check("cash at pickup: no card", !cardEligible(order({ paymentMethod: "cash", shippingMethod: "pickup" }), products));
check("pickup paid by invoice: card ok", cardEligible(order({ shippingMethod: "pickup" }), products));
check("under 50 cents (gift balance paid the rest): no card", !cardEligible(order({ total: 0.49 }), products));
check("$0 order: no card", !cardEligible(order({ total: 0 }), products));
check("cents are exact", toCents(19.99) === 1999 && toCents(0.1 + 0.2) === 30 && toCents(1234.565) === 123457, [toCents(19.99), toCents(0.3), toCents(1234.565)]);

const secret = "whsec_unit_test_secret";
const body = JSON.stringify({ type: "checkout.session.completed", data: { object: { id: "cs_1" } } });
const now = 1_800_000_000;
const sign = (t, b = body, s = secret) => crypto.createHmac("sha256", s).update(`${t}.${b}`).digest("hex");
check("good signature passes", verifyStripeSignature(body, `t=${now},v1=${sign(now)}`, secret, now));
check("one good v1 among several passes (secret rollover)", verifyStripeSignature(body, `t=${now},v1=${"0".repeat(64)},v1=${sign(now)},v0=abc`, secret, now));
check("changed body fails", !verifyStripeSignature(body.replace("cs_1", "cs_2"), `t=${now},v1=${sign(now)}`, secret, now));
check("wrong secret fails", !verifyStripeSignature(body, `t=${now},v1=${sign(now, body, "whsec_other")}`, secret, now));
check("older than 5 minutes fails", !verifyStripeSignature(body, `t=${now - 301},v1=${sign(now - 301)}`, secret, now));
check("no signature fails", !verifyStripeSignature(body, `t=${now}`, secret, now) && !verifyStripeSignature(body, "", secret, now));
check("no secret set fails", !verifyStripeSignature(body, `t=${now},v1=${sign(now, body, "")}`, "", now));
check("junk header fails", !verifyStripeSignature(body, "garbage", secret, now) && !verifyStripeSignature(body, `t=${now},v1=zz`, secret, now));

console.log(`${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
