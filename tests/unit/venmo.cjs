// Venmo inbox: reading the email, the DKIM security check, and matching.
// Run: node tests/unit/venmo.cjs   (offline: a test key stands in for Venmo's)
const path = require("path"), fs = require("fs"), os = require("os");
const repo = path.resolve(__dirname, "../..");
const ts = require(path.join(repo, "node_modules/typescript"));
const load = (file, deps = {}) => {
  const js = ts.transpileModule(fs.readFileSync(path.join(repo, file), "utf8"), { compilerOptions: { module: 1, target: 7, esModuleInterop: true } }).outputText;
  const mod = { exports: {} };
  const req = (n) => (n in deps ? deps[n] : n === "mailauth" ? require(path.join(repo, "node_modules/mailauth")) : require(n));
  new Function("module", "exports", "require", js)(mod, mod.exports, req);
  return mod.exports;
};
const parse = load("lib/venmoParse.ts");
const match = load("lib/venmoMatch.ts");
// Zelle bank = the brand.config default (Wells Fargo).
const brandStub = { brand: { payments: { zelleBank: { name: "Wells Fargo", domain: "wellsfargo.com" } } } };
const verify = load("lib/venmoVerify.ts", { "./venmoParse": parse, "./brand": brandStub });
const { build } = require(path.join(repo, "tests/e2e/venmo-sign.cjs"));

let pass = 0, fail = 0;
const check = (name, ok, d) => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : "  -> " + JSON.stringify(d)}`); };

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "venmo-"));
  process.env.DKIM_TEST_KEYS_FILE = path.join(dir, "keys.json");
  process.env.VENMO_ACCOUNT_EMAIL = "owner@example.com";
  delete process.env.VERCEL;
  const mk = async (id, o = {}) => fs.readFileSync((await build(dir, repo, id, o)).file, "utf8");

  // ---- reading
  const good = await mk("good", { payer: "Shannon Garrett", amount: 64, note: "Consultation for Shannon Garrett #4K9Q2X", txn: "4123456789012345678" });
  let p = parse.parseVenmo(good);
  check("parse: payer, amount, note, transaction id", p.ok && p.payer === "Shannon Garrett" && p.amount === 64 && p.note === "Consultation for Shannon Garrett #4K9Q2X" && p.txnId === "4123456789012345678", p);
  p = parse.parseVenmo(await mk("html", { html: true, payer: "Ana María López", amount: 1234.5, note: "thank you!", txn: "" }));
  check("parse: HTML-only, base64, accents, $1,234.50", p.ok && p.payer === "Ana María López" && p.amount === 1234.5 && p.note === "thank you!" && !p.txnId, p);
  p = parse.parseVenmo(await mk("fwd", { fwd: true }));
  check("parse: a 'Fwd:' subject still reads", p.ok && p.payer === "Shannon Garrett", p);
  p = parse.parseVenmo(await mk("newfmt", { subject: "Jess Miley-Rhoades paid $150.00 to your Venmo account", payer: "Jess Miley-Rhoades", amount: 150, note: "Consultation for Jess Rhoades #ABC123" }));
  check("parse: newer 'paid $X to your …' subject", p.ok && p.payer === "Jess Miley-Rhoades" && p.amount === 150 && p.note === "Consultation for Jess Rhoades #ABC123", p);
  p = parse.parseVenmo((await mk("newfmt2", { subject: "Marisa Strong paid $1,130.00 to your Venmo Business profile", payer: "Marisa Strong", amount: 1130 })).replace(/Marisa Strong paid you/g, "Marisa Strong paid $1,130.00 to your Venmo Business profile"));
  check("parse: newer format in subject and body, $1,130.00", p.ok && p.payer === "Marisa Strong" && p.amount === 1130, p);
  p = parse.parseVenmo(await mk("youpaid2", { subject: "You paid Shannon Garrett $64.00 to your …" }));
  check("parse: 'You paid …' still isn't a payment to us", !p.ok, p);
  let g = parse.guessVenmo(await mk("odd", { subject: "Money from Venmo: Dana Ray sent $42.50 to Sam", note: "for order #AB12CD thanks" }));
  check("guess: unfamiliar layout → amount, payer, #ref note", g.amount === 42.5 && g.payer === "Dana Ray", g);
  check("guess: note line with the #ref", /#AB12CD/.test(g.note), g);
  g = parse.guessVenmo(await mk("odd2", { subject: "Your receipt", note: "x" }));
  check("guess: no name in subject → payer from the body line", g.payer === "Shannon Garrett" && g.amount === 64, g);
  // Venmo's 2026 HTML layout (made-up names): headline twice, amount split up,
  // a pay-link note with + for spaces, a letters-and-digits transaction id.
  const layout2026 = (note) => ["From: Venmo <venmo@venmo.com>", "To: owner@example.com", "Subject: Dana Ray-Lopez paid $150.00 to your Venmo account", "Date: Wed, 11 Nov 2026 20:00:00 +0000", "Content-Type: text/html; charset=utf-8", "", `<html><head><title>Dana ray-lopez paid you $150.00</title></head><body><div>Dana ray-lopez paid you $150.00</div><table><tr><td><p>Dana ray-lopez paid you</p></td></tr><tr><td><div>$</div><div>150</div><div style="display:none">.</div><div>00</div></td></tr><tr><td><p class="transaction-note">${note}</p></td></tr><tr><td><a href="https://venmo.com/x">See transaction</a></td></tr></table><p>Transaction details</p><p>Date</p><p>Nov 11, 2026</p><p>Transaction ID</p><p>1NL67631CH793934Y</p><p>Sent to</p><p>@shop-owner</p></body></html>`].join("\r\n");
  p = parse.parseVenmo(layout2026("Box of choc. TY"));
  check("parse: 2026 layout → payer, amount, note (not the repeated headline), letter+digit transaction id", p.ok && p.payer === "Dana Ray-Lopez" && p.amount === 150 && p.note === "Box of choc. TY" && p.txnId === "1NL67631CH793934Y", p);
  p = parse.parseVenmo(layout2026("Consultation+for+Dana+ray+#5ZCNN6"));
  check("parse: a + for spaces note reads as words and keeps the #ref", p.ok && p.note === "Consultation for Dana ray #5ZCNN6", p);
  p = parse.parseVenmo(await mk("youpaid", { subject: "You paid Shannon Garrett $64.00" }));
  check("parse: 'You paid …' isn't a payment to us", !p.ok, p);
  p = parse.parseVenmo(await mk("request", { subject: "Shannon Garrett requests $64.00", note: "x" }).then((m) => m.replace(/paid you/g, "requests")));
  check("parse: a request isn't a payment", !p.ok, p);
  check("parse: encoded subject words", parse.decodeWords("=?utf-8?Q?Ana_Mar=C3=ADa?= =?utf-8?B?IHBhaWQgeW91?=") === "Ana María paid you", parse.decodeWords("=?utf-8?Q?Ana_Mar=C3=ADa?= =?utf-8?B?IHBhaWQgeW91?="));

  check("names: double-barrelled surname (Jess Miley-Rhoades ~ Jess Rhoades)", match.namesMatch("Jess Miley-Rhoades", "Jess Rhoades") && match.namesMatch("Jess Rhoades", "Jess Miley-Rhoades"), null);
  check("names: different first name with that surname doesn't match", !match.namesMatch("Kim Miley-Rhoades", "Jess Rhoades"), null);

  // ---- security
  let v = await verify.verifyVenmo(good);
  check("dkim: genuine Venmo email (signed d=venmo.com, aligned) passes", v.ok, v);
  v = await verify.verifyVenmo(await mk("t1", { tamper: ["$64.00", "$640.00"] }));
  check("dkim: amount changed after signing → quarantined", !v.ok, v);
  v = await verify.verifyVenmo(await mk("t2", { tamper: ["Shannon Garrett paid you $64.00", "Shannon Garrett paid you $99.00"], note: "x" }));
  check("dkim: subject changed after signing → quarantined", !v.ok, v);
  v = await verify.verifyVenmo(await mk("t3", { signDomain: "attacker.test" }));
  check("dkim: signed by another domain → quarantined", !v.ok && /attacker\.test/.test(v.reason), v);
  v = await verify.verifyVenmo(await mk("t4", { unsigned: true }));
  check("dkim: no signature → quarantined", !v.ok && /No DKIM/.test(v.reason), v);
  v = await verify.verifyVenmo(await mk("t5", { from: "Venmo <venmo@venmo-payments.test>", signDomain: "attacker.test" }));
  check("dkim: From not @venmo.com → quarantined", !v.ok && /Not from Venmo/.test(v.reason), v);
  v = await verify.verifyVenmo(await mk("t6", { to: "someone-else@example.com" }));
  check("dkim: a real Venmo email to someone else's account → quarantined", !v.ok && /not to the Venmo account/.test(v.reason), v);
  v = await verify.verifyVenmo(await mk("t7", { extraSubject: "Shannon Garrett paid you $900.00" }));
  check("dkim: a second Subject added on top → quarantined", !v.ok && /Subject/.test(v.reason), v);
  v = await verify.verifyVenmo(await mk("t8", { bodyLength: 40 }));
  check("dkim: signature covering only part of the body (l=) → quarantined", !v.ok, v);

  // ---- through a Google Group (VENMO_ACCOUNT_EMAIL is the group, e.g. support@)
  v = await verify.verifyVenmo(await mk("g1", { group: {} }));
  check("group: From rewritten by the group, Google's ARC shows Venmo passed → passes", v.ok, v);
  p = parse.parseVenmo(await mk("g1b", { group: { footer: true }, payer: "Kelly Huber", amount: 200 }));
  check("group: still reads payer and amount (with a group footer)", p.ok && p.payer === "Kelly Huber" && p.amount === 200, p);
  v = await verify.verifyVenmo(await mk("g1c", { group: { footer: true } }));
  check("group: a group footer added to the body still passes", v.ok, v);
  v = await verify.verifyVenmo(await mk("g2", { group: { tamper: ["$64.00", "$640.00"] } }));
  check("group: amount changed after Google sealed it → quarantined", !v.ok, v);
  v = await verify.verifyVenmo(await mk("g3", { group: { sealer: "attacker.test" } }));
  check("group: record sealed by someone other than Google → quarantined", !v.ok && /not only by Google/.test(v.reason), v);
  v = await verify.verifyVenmo(await mk("g4", { group: { firstDkim: "attacker.test" }, signDomain: "attacker.test" }));
  check("group: first hop shows a non-Venmo signature → quarantined", !v.ok && /Venmo's signature/.test(v.reason), v);
  v = await verify.verifyVenmo(await mk("g5", { group: { firstDmarc: "fail" } }));
  check("group: first hop shows DMARC failing → quarantined", !v.ok, v);
  v = await verify.verifyVenmo(await mk("g6", { group: { noArc: true } }));
  check("group: group From with no Google record → quarantined", !v.ok && /no Google forwarding record/.test(v.reason), v);
  v = await verify.verifyVenmo(await mk("g7", { group: { address: "someone-else@example.com" }, to: "someone-else@example.com" }));
  check("group: a different group/account → quarantined", !v.ok && /Not from Venmo/.test(v.reason), v);
  v = await verify.verifyVenmo(await mk("g8", { group: { tamper: ["To: owner@example.com", "To: owner@example.com, x@example.com"] } }));
  check("group: To changed after Google sealed it → quarantined", !v.ok, v);
  const was = process.env.VENMO_ACCOUNT_EMAIL; delete process.env.VENMO_ACCOUNT_EMAIL;
  v = await verify.verifyVenmo(good);
  check("dkim: without VENMO_ACCOUNT_EMAIL everything is quarantined", !v.ok && /VENMO_ACCOUNT_EMAIL/.test(v.reason), v);
  process.env.VENMO_ACCOUNT_EMAIL = was;
  process.env.VERCEL = "1";
  v = await verify.verifyVenmo(good);
  check("dkim: the test key is ignored on Vercel (real DNS only)", !v.ok, v);
  delete process.env.VERCEL;

  // ---- Zelle (Wells Fargo, the default bank), through a Google Group like Venmo
  const zg = await mk("z1", { zelle: true, group: {}, payer: "Kelly Huber", amount: 1, note: "Order #4K9Q2X", txn: "0PE0XBF1MUUW" });
  check("zelle: recognised by its subject", parse.isZelle(zg) && !parse.isZelle(good), null);
  p = parse.parseZelle(zg);
  check("zelle: payer, amount, memo, confirmation", p.ok && p.payer === "Kelly Huber" && p.amount === 1 && p.note === "Order #4K9Q2X" && p.txnId === "0PE0XBF1MUUW", p);
  p = parse.parseZelle(await mk("z2", { zelle: true, group: {}, payer: "Ana María López", amount: 1234.5, note: "" }));
  check("zelle: no memo, accents, $1,234.50", p.ok && p.payer === "Ana María López" && p.amount === 1234.5 && p.note === "", p);
  v = await verify.verifyVenmo(zg, "zelle");
  check("zelle: Google's record shows Wells Fargo passed → passes", v.ok, v);
  v = await verify.verifyVenmo(zg);
  check("zelle: a Zelle email doesn't pass as Venmo", !v.ok, v);
  v = await verify.verifyVenmo(await mk("z3", { group: {} }), "zelle");
  check("zelle: a Venmo email doesn't pass as Zelle", !v.ok && /Wells Fargo/.test(v.reason), v);
  v = await verify.verifyVenmo(await mk("z4", { zelle: true, group: { tamper: ["Subject: You received money with Zelle", "Subject: You received money with Zelle (2)"] }, amount: 1 }), "zelle");
  check("zelle: subject changed after Google sealed it → quarantined", !v.ok, v);
  v = await verify.verifyVenmo(await mk("z5", { zelle: true, group: { firstDkim: "attacker.test", fromDomain: "attacker.test" }, signDomain: "attacker.test" }), "zelle");
  check("zelle: first hop shows a non-Wells Fargo signature → quarantined", !v.ok, v);
  v = await verify.verifyVenmo(await mk("z6", { zelle: true }), "zelle");
  check("zelle: sent straight from Wells Fargo (not via the group) → passes", v.ok, v);
  v = await verify.verifyVenmo(await mk("z7", { zelle: true, from: "Wells Fargo <alerts@wellsfargo.attacker.test>", signDomain: "attacker.test" }), "zelle");
  check("zelle: look-alike domain → quarantined", !v.ok, v);

  // ---- matching
  const now = Date.now();
  const orders = [
    { id: "ord_1_aaaaaa4k9q2x", userName: "Shannon Garrett", total: 64, createdAt: now },
    { id: "ord_2_bbbbbb7hh3mm", userName: "Samantha Lee", total: 42.5, createdAt: now },
    { id: "ord_3_cccccc1zz9qq", userName: "Pat Doe", total: 30, createdAt: now },
    { id: "ord_4_dddddd2yy8ww", userName: "Pat Doe", total: 30, createdAt: now },
    { id: "ord_5_eeeeee5xx5ee", userName: "Robin Hart", total: 18, createdAt: now },
  ];
  let m = match.matchPayment({ payer: "Someone Else", amount: 64, note: "Consultation for Shannon Garrett #4K9Q2X" }, orders);
  check("match: #ref in the note → strong", m.strength === "strong" && m.orderId === orders[0].id && !m.amountDiffers, m);
  m = match.matchPayment({ payer: "Shannon Garrett", amount: 60, note: "#4k9q2x" }, orders);
  check("match: #ref but a different amount → strong, flagged", m.strength === "strong" && m.amountDiffers === true, m);
  m = match.matchPayment({ payer: "X", amount: 64, note: "order 4K9Q2X thanks" }, orders);
  check("match: bare ref in the note → strong", m.strength === "strong" && m.orderId === orders[0].id, m);
  m = match.matchPayment({ payer: "Sam Lee", amount: 42.5, note: "tea!" }, orders);
  check("match: same amount + nickname (Sam ~ Samantha Lee) → medium", m.strength === "medium" && m.orderId === orders[1].id, m);
  m = match.matchPayment({ payer: "Shanon Garret", amount: 64, note: "" }, orders);
  check("match: same amount + misspelt name → medium", m.strength === "medium" && m.orderId === orders[0].id, m);
  m = match.matchPayment({ payer: "Pat Doe", amount: 30, note: "" }, orders);
  check("match: two orders, same name and amount → weak (a person picks)", m.strength === "weak" && !m.orderId && m.candidates.length === 2, m);
  m = match.matchPayment({ payer: "Jordan Blue", amount: 18, note: "for the tincture" }, orders);
  check("match: amount only → weak, never suggested", m.strength === "weak" && !m.orderId && m.candidates[0] === orders[4].id, m);
  m = match.matchPayment({ payer: "Jordan Blue", amount: 77, note: "" }, orders);
  check("match: nothing in common → none", m.strength === "none", m);
  m = match.matchPayment({ payer: "X", amount: 64, note: "", text: "See transaction https://venmo.com/#4K9Q2X" }, orders);
  check("match: a #ref inside a link doesn't count", m.strength !== "strong", m);
  // Look-alike characters in the typed ref: 0 for O, 1 for I (order O3I3XO, Nov 27)
  const lo = [{ id: "ord_9_ffffffo3i3xo", userName: "Nick Test", total: 52, createdAt: now }, { id: "ord_8_gggggg9pp9pp", userName: "Other Person", total: 52, createdAt: now }];
  m = match.matchPayment({ payer: "Someone Else", amount: 52, note: "order 03I3X0" }, lo);
  check("match: ref typed with 0 for O → likely match to that order", m.strength === "medium" && m.orderId === lo[0].id && /03I3X0/.test(m.why), m);
  m = match.matchPayment({ payer: "Someone Else", amount: 52, note: "#0313X0 thanks" }, lo);
  check("match: ref typed with 0/O and 1/I both mixed up → likely match", m.strength === "medium" && m.orderId === lo[0].id, m);
  m = match.matchPayment({ payer: "Someone Else", amount: 50, note: "03I3X0" }, lo);
  check("match: look-alike ref but a different amount → only a hint, listed first", m.strength === "weak" && !m.orderId && m.candidates[0] === lo[0].id, m);
  check("ref: look-alikes fold together", match.looseRef("O3I3XO") === match.looseRef("03i3x0") && match.looseRef("ABL1") === match.looseRef("AB11") && match.looseRef("ABC") !== match.looseRef("ABD"), null);
  check("names: different first names don't match", !match.namesMatch("John Smith", "Mary Smith"), null);

  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`\n${pass}/${pass + fail} passed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
