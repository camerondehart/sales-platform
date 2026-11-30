// Staff reply email: one greeting, one sign-off (lib/handoffReply.ts). Run: node tests/unit/handoff-reply.cjs
const path = require("path"), fs = require("fs");
const repo = path.resolve(__dirname, "../..");
const ts = require(path.join(repo, "node_modules/typescript"));
const js = ts.transpileModule(fs.readFileSync(path.join(repo, "lib/handoffReply.ts"), "utf8"), { compilerOptions: { module: 1, target: 7 } }).outputText;
const escapeHtml = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const mod = { exports: {} };
new Function("module", "exports", "require", js)(mod, mod.exports, (m) => (m === "./invoiceEmail" ? { escapeHtml } : m === "./brand" ? { brand: { name: "Northwind Goods", shortName: "Northwind" } } : require(m)));
const { cleanReplyBody, handoffReplyHtml } = mod.exports;
let pass = 0, fail = 0;
const check = (name, ok, d) => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : "  -> " + JSON.stringify(d)}`); };
const count = (h, re) => (h.match(re) || []).length;

const riley = "Hi Riley,\n\nThanks for your patience while we checked this. Your order is ready.\n\nPlease follow the pickup instructions.\n\nWarmly,\nThe Northwind team";
const c1 = cleanReplyBody(riley);
check("greeting line and team sign-off are taken out", c1.body === "Thanks for your patience while we checked this. Your order is ready.\n\nPlease follow the pickup instructions." && !c1.signer, c1);
const e = { name: "Riley Moss", summary: "Order Ref HPFDMJ was marked completed, but never collected; local pickup." };
const h = handoffReplyHtml(e, riley, "Concierge");
check("Riley's email says Hi Riley once", count(h, /Hi Riley,/g) === 1, count(h, /Hi Riley,/g));
check("Riley's email signs off once", count(h, /Warmly,/g) === 1 && count(h, /The Northwind team/g) === 1, [count(h, /Warmly,/g), count(h, /The Northwind team/g)]);
check("header names the order ref", /About order ref HPFDMJ/.test(h));
check("request quote kept", /Your request to our Concierge/.test(h) && /never collected/.test(h));

const plain = "Your order is ready and waiting.";
check("plain text is left alone", cleanReplyBody(plain).body === plain);
const h2 = handoffReplyHtml(e, plain, "Concierge");
check("plain text still gets one greeting and sign-off", count(h2, /Hi Riley,/g) === 1 && count(h2, /Warmly,/g) === 1);

const inline = cleanReplyBody("Hi Riley, thanks for waiting. It's in the fridge.");
check("inline greeting trimmed, sentence capitalised", inline.body === "Thanks for waiting. It's in the fridge.", inline);

const morgan = cleanReplyBody("Hello!\nIt's packed and waiting.\n\nThanks,\nMorgan");
check("personal sign-off keeps closing and name", morgan.body === "It's packed and waiting." && morgan.closing === "Thanks" && morgan.signer === "Morgan", morgan);
const hg = handoffReplyHtml(e, "Hello!\nIt's packed and waiting.\n\nThanks,\nMorgan", "Concierge");
check("personal sign-off shown once, no team sign-off added", count(hg, /Thanks,/g) === 1 && /Morgan/.test(hg) && !/The Northwind team/.test(hg) && !/Hello!/.test(hg));

const lone = cleanReplyBody("It's ready.\n\nWarmly,");
check("closing word alone taken out", lone.body === "It's ready." && !lone.signer, lone);
const team = cleanReplyBody("It's ready.\n— The Northwind Team");
check("team line alone taken out", team.body === "It's ready.", team);
const onlyHi = cleanReplyBody("Hi Riley,");
check("never sends an empty body", onlyHi.body === "Hi Riley,", onlyHi);
const last = cleanReplyBody("It's ready.\nThanks for being patient with us.");
check("a real last sentence is kept", last.body === "It's ready.\nThanks for being patient with us.", last);

const xss = handoffReplyHtml({ name: "<b>Eve</b>", summary: "<script>x</script>" }, "<img src=x onerror=alert(1)> **ready**\n\n- one\n- two", "Concierge");
check("markup is escaped, bold and lists drawn", !/<script>|<img|<b>Eve/.test(xss) && /<strong>ready<\/strong>/.test(xss) && /<li[^>]*>one<\/li>/.test(xss));
check("no order ref = About your request", /About your request/.test(xss));

console.log(`\n${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
