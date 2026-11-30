// No stacking: "A member shouldn't be able to stack
// discounts, period. It should just take the best of." Every item gets ONE
// discount (sale / sitewide sale, BOGO, bundle, the cart rule or the code),
// whichever saves the customer the most.
// Run: node tests/unit/no-stacking.cjs
const path = require("path"), fs = require("fs");
const repo = path.resolve(__dirname, "../..");
const ts = require(path.join(repo, "node_modules/typescript"));
const load = (file, req) => {
  const js = ts.transpileModule(fs.readFileSync(path.join(repo, file), "utf8"), { compilerOptions: { module: 1, target: 7, esModuleInterop: true } }).outputText;
  const mod = { exports: {} };
  new Function("module", "exports", "require", js)(mod, mod.exports, req);
  return mod.exports;
};
const pr = load("lib/pricing.ts", require);
const bundles = load("lib/bundles.ts", (m) => (m === "./pricing" ? pr : require(m)));
let pass = 0, fail = 0;
const check = (name, ok, d) => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : "  -> " + JSON.stringify(d)}`); };
const total = (r) => Math.round((r.subtotal - r.discount - r.codeSavings) * 100) / 100;
const pct = (v, cap) => ({ type: "percentage", value: v, ...(cap !== undefined ? { cap } : {}) });
const fixed = (v) => ({ type: "fixed", value: v });

const sale15 = { id: "s", price: "$65", promo: { type: "percent", percent: 15 } }; // $55.25
const plain = { id: "p", price: "$110" };
const site = { id: "w", price: "$100", sitePromo: 25 }; // sitewide 25% → $75
const bogo = { id: "g", price: "$40", promo: { type: "bogo", percent: 50 } };
const fixedSale = { id: "f", price: "$50", salePrice: "$45" };

// Sale + code: the code never comes off a sale price.
let r = bundles.priceCart([{ product: sale15, quantity: 1 }], [], null, undefined, pct(10));
check("15% sale beats a 10% code: code not used, $55.25", total(r) === 55.25 && r.codeSavings === 0 && r.codeBeaten === true, r);
r = bundles.priceCart([{ product: sale15, quantity: 1 }], [], null, undefined, pct(20));
check("20% code beats a 15% sale: 20% off $65 = $52, not $44.20", total(r) === 52 && r.codeSavings === 3.25, r);
r = bundles.priceCart([{ product: sale15, quantity: 6 }, { product: plain, quantity: 1 }], [], null, undefined, pct(10));
check("mixed cart: sale items keep the sale, the 10% code takes $11 off the full-price item only", total(r) === 441.5 - 11 && r.codeSavings === 11, r);
r = bundles.priceCart([{ product: sale15, quantity: 6 }, { product: plain, quantity: 1 }], [], null, undefined, pct(20));
check("mixed cart: a 20% code beats the sale on every item", total(r) === Math.round((390 + 110) * 0.8 * 100) / 100 && !r.codeBeaten, r);

// Sitewide sale + code.
r = bundles.priceCart([{ product: site, quantity: 2 }], [], null, undefined, pct(15));
check("sitewide 25% beats a 15% code: $150, code not used", total(r) === 150 && r.codeBeaten === true, r);
r = bundles.priceCart([{ product: site, quantity: 2 }], [], null, undefined, pct(40));
check("40% code beats sitewide 25%: $120", total(r) === 120, r);

// Fixed-dollar codes only come off what isn't already cheaper.
r = bundles.priceCart([{ product: sale15, quantity: 1 }, { product: plain, quantity: 1 }], [], null, undefined, fixed(20));
check("$20 code comes off the full-price item, the sale stays", total(r) === 55.25 + 90 && r.codeSavings === 20, r);
r = bundles.priceCart([{ product: fixedSale, quantity: 1 }], [], null, undefined, fixed(3));
check("$3 code doesn't beat a $5 sale: not used", total(r) === 45 && r.codeBeaten === true, r);
r = bundles.priceCart([{ product: fixedSale, quantity: 1 }], [], null, undefined, fixed(8));
check("$8 code beats a $5 sale: $42, not $37", total(r) === 42 && r.codeSavings === 3, r);

// $100 percentage cap kept (and a member's own limit).
const big = { id: "b", price: "$800" };
r = bundles.priceCart([{ product: big, quantity: 1 }], [], null, undefined, pct(20));
check("20% code on $800: $100 cap kept", r.codeSavings === 100 && r.codeCapped === true, r);
r = bundles.priceCart([{ product: big, quantity: 1 }], [], null, undefined, pct(20, 50));
check("member's own $50 limit kept", r.codeSavings === 50, r);

// BOGO vs sale price, and BOGO vs code.
const bogoSale = { id: "h", price: "$40", salePrice: "$35", promo: { type: "bogo", percent: 50 } };
check("BOGO + its own sale price: the better one ($60 BOGO, not $52.50)", pr.lineDiscount(bogoSale, 2) === 10 && 70 - pr.lineDiscount(bogoSale, 2) === 60, pr.lineDiscount(bogoSale, 2));
r = bundles.priceCart([{ product: bogo, quantity: 2 }], [], null, undefined, pct(10));
check("BOGO beats a 10% code: $60", total(r) === 60 && r.codeBeaten === true, r);
r = bundles.priceCart([{ product: bogo, quantity: 2 }], [], null, undefined, pct(30));
check("30% code beats BOGO 50% on the 2nd: $56, BOGO dropped", total(r) === 56 && r.promoSavings === 0, r);

// The cart rule ("buy N, save X%") and codes: one or the other, never on top of a sale.
const rule = { enabled: true, minItems: 3, percent: 10 };
r = bundles.priceCart([{ product: sale15, quantity: 3 }], [], rule);
check("cart rule 10% doesn't stack on a 15% sale", total(r) === 165.75 && r.ruleSavings === 0, r);
r = bundles.priceCart([{ product: plain, quantity: 3 }], [], rule, undefined, pct(5));
check("rule 10% beats a 5% code: rule used, code not", r.ruleSavings === 33 && r.codeSavings === 0 && r.codeBeaten === true, r);
r = bundles.priceCart([{ product: plain, quantity: 3 }], [], rule, undefined, pct(15));
check("15% code beats the 10% rule: code only", r.ruleSavings === 0 && r.codeSavings === 49.5, r);

// Bundles: priced on regular prices; a code can beat a bundle.
const a = { id: "a", price: "$20", salePrice: "$18" }, b = { id: "c", price: "$30" };
const set = [{ id: "bx", name: "Pair", items: [{ productId: "a", qty: 1 }, { productId: "c", qty: 1 }], type: "percent", value: 20, active: true, createdAt: 0, updatedAt: 0 }];
r = bundles.priceCart([{ product: a, quantity: 1 }, { product: b, quantity: 1 }], set, null);
check("20% bundle is off REGULAR prices ($40), not on top of the sale ($38.40)", total(r) === 40 && r.bundleSavings === 8, r);
r = bundles.priceCart([{ product: a, quantity: 1 }, { product: b, quantity: 1 }], set, null, undefined, pct(30));
check("30% code beats the 20% bundle: $35, no bundle", total(r) === 35 && r.bundles.length === 0 && r.codeSavings === 13, r);
r = bundles.priceCart([{ product: a, quantity: 1 }, { product: b, quantity: 1 }], set, null, undefined, pct(10));
check("10% code loses to the bundle: bundle kept, code not used", total(r) === 40 && r.codeBeaten === true, r);
const weak = [{ ...set[0], value: 3 }];
r = bundles.priceCart([{ product: a, quantity: 1 }, { product: b, quantity: 1 }], weak, null);
check("a bundle weaker than the sale isn't used", total(r) === 48 && r.bundles.length === 0, r);

// No code, no rule, no bundles: exactly the sale prices as before.
r = bundles.priceCart([{ product: sale15, quantity: 2 }, { product: plain, quantity: 1 }], [], null);
check("plain cart unchanged", total(r) === 220.5 && r.discount === 0, r);

// Loyalty points are a discount too: only items with no discount at all.
r = bundles.priceCart([{ product: sale15, quantity: 2 }, { product: plain, quantity: 1 }], [], null);
check("points can pay for the full-price item only ($110)", r.fullPriceLeft === 110, r);
r = bundles.priceCart([{ product: sale15, quantity: 2 }, { product: plain, quantity: 1 }], [], null, undefined, pct(10));
check("a code took the full-price item: nothing left for points", r.fullPriceLeft === 0, r);
r = bundles.priceCart([{ product: site, quantity: 3 }], [], null);
check("everything on a sitewide sale: no points", r.fullPriceLeft === 0, r);
r = bundles.priceCart([{ product: bogo, quantity: 1 }], [], null);
check("one BOGO item alone has no deal yet: points can pay for it", r.fullPriceLeft === 40, r);

console.log(`${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
