// Pay by card / Apple Pay (lib/cardPay.ts): who can pay by card, and the Stripe webhook signature.
// Run: node tests/unit/card-pay.cjs
const path = require("path"), fs = require("fs"), crypto = require("crypto");
const repo = path.resolve(__dirname, "../..");
const ts = require(path.join(repo, "node_modules/typescript"));
const js = ts.transpileModule(fs.readFileSync(path.join(repo, "lib/cardPay.ts"), "utf8"), { compilerOptions: { module: 1, target: 7, esModuleInterop: true } }).outputText;
// lib/cardPay.ts imports ./giftCardRules (pure): load it the same way.
const load = (file) => {
  const out = ts.transpileModule(fs.readFileSync(path.join(repo, file), "utf8"), { compilerOptions: { module: 1, target: 7, esModuleInterop: true } }).outputText;
  const m = { exports: {} };
  new Function("module", "exports", "require", out)(m, m.exports, (id) => (id === "./giftCardRules" ? load("lib/giftCardRules.ts") : id === "./periods" ? load("lib/periods.ts") : id === "./brand" || id === "@/lib/brand" ? { brand: { name: "Northwind Goods", shortName: "Northwind", timezone: "America/Los_Angeles", timezoneLabel: "Pacific" } } : require(id)));
  return m.exports;
};
const mod = { exports: load("lib/cardPay.ts") };
const { cardEligible, verifyStripeSignature, toCents, giftCardCharge, cardGiftEligible } = mod.exports;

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
// Pay by card for member orders through a gift card rounded UP to the next $5.
check("$22.50 order: $25 gift card", giftCardCharge(22.5) === 25, giftCardCharge(22.5));
check("$20.00 order stays $20", giftCardCharge(20) === 20, giftCardCharge(20));
check("$20.01 order: $25", giftCardCharge(20.01) === 25, giftCardCharge(20.01));
check("$0.30 left after gift balance: $5", giftCardCharge(0.3) === 5, giftCardCharge(0.3));
check("$99.99: $100, $100.00: $100", giftCardCharge(99.99) === 100 && giftCardCharge(100) === 100);
check("float noise doesn't round up a whole $5 (0.1+0.2 style)", giftCardCharge(14.999999999) === 15 && giftCardCharge(35.000000001) === 35, [giftCardCharge(14.999999999), giftCardCharge(35.000000001)]);
check("$0: nothing", giftCardCharge(0) === 0);
const mOrder = (o = {}) => ({ ...order({ items: [{ productId: "mem" }] }), source: "member", userId: "u_1", ...o });
check("member order with members-only products: card through a gift card", cardGiftEligible(mOrder()));
check("…even a few cents left after gift balance", cardGiftEligible(mOrder({ total: 0.3 })));
check("…not cash at pickup", !cardGiftEligible(mOrder({ paymentMethod: "cash", shippingMethod: "pickup" })));
check("…not when paid, cancelled or nothing to pay", !cardGiftEligible(mOrder({ status: "paid" })) && !cardGiftEligible(mOrder({ status: "cancelled" })) && !cardGiftEligible(mOrder({ total: 0 })));
check("…not a public-shop (guest) order or a gift card purchase", !cardGiftEligible(mOrder({ source: "retail" })) && !cardGiftEligible(mOrder({ userId: "guest_a@b.co" })) && !cardGiftEligible(mOrder({ giftCardOrder: true })));
check("…not a question (inquiry)", !cardGiftEligible(mOrder({ isInquiry: true })));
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

// How a member order paid by card through a gift card is shown (lib/cardGiftView.ts).
{
  const { cardGiftPairs, cardGiftPart, shownTotal, otherGiftApplied } = load("lib/cardGiftView.ts");
  const prod = { id: "o_prod", total: 0, giftCardApplied: 27.5, paidByCard: { sessionId: "cs_9", amount: 25, giftCard: "ABCD", applied: 22.5 } };
  const gift = { id: "o_gift", total: 25, giftCardOrder: true, paidByCard: { sessionId: "cs_9", amount: 25 } };
  const kept = { id: "o_kept", total: 40, paidByCard: { sessionId: "cs_8", amount: 40, giftCard: "EFGH", applied: 0 } };
  const keptGift = { id: "o_kgift", total: 40, giftCardOrder: true, paidByCard: { sessionId: "cs_8", amount: 40 } };
  const plain = { id: "o_plain", total: 30 };
  const p = cardGiftPairs([prod, gift, kept, keptGift, plain]);
  check("view: order shows its real total, not $0", shownTotal(prod) === 22.5 && cardGiftPart(prod) === 22.5, shownTotal(prod));
  check("view: other gift balance still shows on its own line", otherGiftApplied(prod) === 5, otherGiftApplied(prod));
  check("view: gift card order sits inside its order and leaves the list", p.inside.get("o_prod") === gift && p.parentOf.get("o_gift") === prod && p.hidden.has("o_gift") && p.hidden.size === 1, [...p.hidden]);
  check("view: card kept whole (nothing applied) keeps its own row", !p.hidden.has("o_kgift") && cardGiftPart(kept) === 0 && shownTotal(kept) === 40);
  check("view: plain and gift card orders unchanged", shownTotal(plain) === 30 && shownTotal(gift) === 25 && cardGiftPart(gift) === 0);
}

// Refund amounts (lib/refundView.ts)
{
  const { holdsCharge, cardRefundLeft, cardRefunded, offsiteLeft, offsiteRefundable, spentOnOrderLeft } = load("lib/refundView.ts");
  const card = { id: "c", total: 30, status: "paid", paidAt: 1, paidByCard: { amount: 30, sessionId: "s" }, refunds: [{ amount: 10, method: "card" }, { amount: 0.1, method: "card" }] };
  check("refund: straight card order holds its charge", holdsCharge(card));
  check("refund: partial refunds add up, left can't go negative", cardRefunded(card) === 10.1 && cardRefundLeft(card) === 19.9, cardRefundLeft(card));
  check("refund: fully refunded = 0 left", cardRefundLeft({ ...card, refunds: [{ amount: 30, method: "card" }, { amount: 5, method: "offsite" }] }) === 0);
  const member = { id: "m", total: 0, status: "paid", paidByCard: { amount: 25, sessionId: "s2", giftCard: "G", applied: 22.5 } };
  const giftO = { id: "g", total: 25, status: "completed", giftCardOrder: true, paidByCard: { amount: 25, sessionId: "s2" }, refunds: [{ amount: 7.5, method: "card", forOrder: "m", fromCard: 2.5 }] };
  check("refund: member order paid through a gift card doesn't hold the charge; its gift card order does", !holdsCharge(member) && holdsCharge(giftO));
  check("refund: spent-on-order part minus what was already refunded for it", spentOnOrderLeft(member, giftO) === 17.5, spentOnOrderLeft(member, giftO));
  check("refund: cancelled member order has nothing spent on it (it went back on the card)", spentOnOrderLeft({ ...member, status: "cancelled" }, giftO) === 0);
  const venmo = { id: "v", total: 40, status: "completed", paidAt: 1, refunds: [{ amount: 15, method: "offsite" }] };
  check("refund: Venmo/Zelle/cash order can be noted off-site, up to what's left", offsiteRefundable(venmo) && offsiteLeft(venmo) === 25);
  check("refund: unpaid or card orders aren't off-site", !offsiteRefundable({ ...venmo, paidAt: undefined }) && !offsiteRefundable(card) && !offsiteRefundable({ ...venmo, status: "pending" }));
}

console.log(`${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
