// Resolved requests never come back in the Manager's take (lib/assistant/managerHandled.ts). Run: node tests/unit/manager-handled.cjs
const path = require("path"), fs = require("fs");
const repo = path.resolve(__dirname, "../..");
const ts = require(path.join(repo, "node_modules/typescript"));
const js = ts.transpileModule(fs.readFileSync(path.join(repo, "lib/assistant/managerHandled.ts"), "utf8"), { compilerOptions: { module: 1, target: 7 } }).outputText;
const mod = { exports: {} };
new Function("module", "exports", "require", js)(mod, mod.exports, require);
const { emailOf, nameOf, handledPeople, chatHandled, isHandledNote, requestsSection, sameAsCleared, keepCleared } = mod.exports;
let pass = 0, fail = 0;
const check = (name, ok, d) => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : "  -> " + JSON.stringify(d)}`); };

const DAY = 86_400_000, now = Date.UTC(2026, 10, 29, 19);
// A real case: a customer's capsule report, resolved Nov 11, came back as a Watch note.
const jen = { name: "Dana Hill", email: "dana@example.com", topic: "order", at: now - 18 * DAY - 3600_000, status: "resolved", resolvedAt: now - 18 * DAY, summary: "Customer reports receiving a tin with only 10 capsules instead of 30." };
const sam = { name: "Sam Lee", email: "sam@example.com", topic: "order", at: now - 2 * DAY, summary: "Where is my order?" }; // no status = open
const reqs = [jen, sam];
check("names and emails come out of a chat's label", emailOf("Dana Hill <Dana@Example.com>") === "dana@example.com" && nameOf("Dana Hill <dana@example.com>") === "Dana Hill" && emailOf("Visitor") === "");
const h = handledPeople(reqs);
check("someone whose requests are all resolved is handled; an open one isn't", h.length === 1 && h[0].name === "Dana Hill", h);
check("an old request still open keeps them off the handled list", handledPeople([jen, { ...jen, status: "open", at: now - DAY }]).length === 0);
check("Dana's chat is covered by her resolved request", chatHandled({ who: "Dana Hill <dana@example.com>", lastAt: jen.at - 600_000 }, reqs));
check("Sam's chat stays (his request is open)", !chatHandled({ who: "Sam Lee <sam@example.com>", lastAt: sam.at }, reqs));
check("a new chat long after the request was resolved stays", !chatHandled({ who: "Dana Hill <dana@example.com>", lastAt: now - DAY }, reqs));
check("visitors are never matched", !chatHandled({ who: "Visitor", lastAt: now }, [{ ...jen, name: "Visitor", email: "" }]));
const note = "Dana Hill reported getting 10 capsules instead of 30 and thought she received the wrong tin. She said she tried one. Open Dana Hill's order in Orders to check what she bought.";
check("the resolved customer's note is dropped", isHandledNote(note, h));
check("a suggestion about her resolved report is dropped", isHandledNote("Reply to Dana Hill's capsule report", h));
check("a new problem with her order number stays", !isHandledNote("Dana Hill's order #92XTRA still says Unpaid.", h));
check("a note with an amount stays", !isHandledNote("Dana Hill sent $40 by Venmo with no order.", h));
check("notes about other people stay", !isHandledNote("Sam Lee asked where his order is.", h) && !isHandledNote("Dana Smith asked about stock.", h));
const sec = requestsSection(reqs, now, "America/Los_Angeles");
check("the material marks resolved requests with their date", /RESOLVED Nov 11, \d+:\d\d (AM|PM) — Dana Hill \(order\) asked Nov 1[01]/.test(sec) && /18 days ago/.test(sec), sec);
check("open requests are listed as waiting", /OPEN \(waiting on staff\):\nSam Lee \(order\)/.test(sec), sec);
check("requests resolved over 30 days ago are left out", !/Old Person/.test(requestsSection([{ ...jen, name: "Old Person", resolvedAt: now - 40 * DAY }], now)));

// Swiped-away notes (Done / Delete) never come back on later reviews.
const swiped = [{ kind: "concerns", text: "Three older orders are still waiting on $1,060.00. Eric Simms's order #UZNF7I ($160.00) has waited 17 days.", how: "done", at: now - DAY }];
check("the same note again is a repeat", sameAsCleared(swiped[0].text, swiped));
check("the same order the next day is a repeat", sameAsCleared("Eric Simms's order #UZNF7I ($160.00) has now waited 18 days.", swiped));
check("mostly the same words is a repeat", sameAsCleared("Three older orders are still waiting on $1,060.00 and Eric Simms's order has waited 18 days.", swiped));
check("a different note isn't", !sameAsCleared("Sam Lee's order #3MCBUB still says Unpaid.", swiped) && !sameAsCleared("Weekends sell best.", swiped));
check("cleared notes are kept 30 days", keepCleared([...swiped, { ...swiped[0], text: "old", at: now - 31 * DAY }], now).length === 1);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
