// Plain English for the Manager's take (lib/assistant/managerPlain.ts). Run: node tests/unit/manager-plain.cjs
const path = require("path"), fs = require("fs");
const repo = path.resolve(__dirname, "../..");
const ts = require(path.join(repo, "node_modules/typescript"));
const js = ts.transpileModule(fs.readFileSync(path.join(repo, "lib/assistant/managerPlain.ts"), "utf8"), { compilerOptions: { module: 1, target: 7 } }).outputText;
const mod = { exports: {} };
new Function("module", "exports", "require", js)(mod, mod.exports, require);
const { concrete, plainProblems, tidyItem, plainList, plainHeadline, plainTitle, asItem, itemsOf, sentences, MAX_WORDS } = mod.exports;
let pass = 0, fail = 0;
const check = (name, ok, d) => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : "  -> " + JSON.stringify(d)}`); };

// Three hard-to-read notes.
const venmo = "Venmo activity confirmed NAGZ16 and linked OY3HVU and GA0XSK without changing their paid status. No confirmation for the $162.00 match on #3MCBUB appears in this log.";
const settings = "Assistant settings, the gift-card setting, and a member status changed without details in the log excerpt. Verify the resulting settings or status if any change was unexpected.";
const pickup = "The eight entries show no pickup completions, failed actions, or unusual sign-ins. This window does not show a pickup completed without a ready email.";
check("the Venmo note is flagged (log talk, no step)", plainProblems({ text: venmo }, "missed").some((p) => /records/.test(p)) && plainProblems({ text: venmo }, "missed").includes("no thing to do"), plainProblems({ text: venmo }, "missed"));
check("the settings note is flagged", plainProblems({ text: settings }, "missed").length > 0);
check("the 'nothing happened' note is flagged", plainProblems({ text: pickup }, "missed").length > 0);
check("a 'nothing happened' note is dropped from Missed", tidyItem({ text: pickup }, "missed") === null && tidyItem({ text: "There were no failed emails." }, "concerns") === null);
const v = tidyItem({ text: venmo }, "missed");
check("log talk sentences are taken out, the rest kept", v && !/log/i.test(v.text) && /NAGZ16/.test(v.text), v);
check("settings note with only log talk and stiff words is gone or plain", (() => { const t = tidyItem({ text: settings }, "missed"); return t === null || (!/excerpt|verify|resulting/i.test(t.text)); })(), tidyItem({ text: settings }, "missed"));

// Another one: a guess about what it could see. Never shown.
const guess = "The only visible activity is a cut-off overnight review that mentions checking whether a pickup was closed before notice. No affected order or missing ready-for-pickup email can be confirmed from the log shown.";
check("a guess about what it could see is flagged", plainProblems({ text: guess }, "missed").some((p) => /guesses/.test(p)), plainProblems({ text: guess }, "missed"));
check("a guess is dropped from Missed even with a step", tidyItem({ text: guess, todo: "Check pickup orders." }, "missed") === null && plainList([guess], "missed").length === 0);
check("'can't be confirmed' notes are dropped from Watch", tidyItem({ text: "A refund for #3MCBUB can't be confirmed.", todo: "Check it." }, "concerns") === null);
check("a vague worry with no order, customer, amount or setting is dropped", tidyItem({ text: "Some pickups might need a look.", todo: "Check pickups." }, "missed") === null);
check("real findings name something", concrete("Sam Lee's order #3MCBUB still says Unpaid.") && concrete("Two orders are waiting.") && concrete("Gift cards were turned off.") && concrete("Jen Lee hasn't picked up her order.") && concrete("Jen's order is late.") && !concrete("Pickups might need a look.") && !concrete("Some pickups might need a look.") && !concrete("Orders may be waiting."));
check("an insight keeps its plain sentence and loses the guess", (() => { const t = tidyItem({ text: "Weekends sell best. Nothing else is visible." }, "insights"); return t && t.text === "Weekends sell best."; })());

const good = { text: "Sam Lee paid $162 by Venmo for order #3MCBUB, but the order still says Unpaid.", todo: "Open Orders → Venmo / Zelle payments and tap Mark paid next to Sam's payment." };
check("a plain note with one step passes", plainProblems(good, "missed").length === 0, plainProblems(good, "missed"));
check("a plain note is kept as it is", JSON.stringify(tidyItem(good, "missed")) === JSON.stringify(good), tidyItem(good, "missed"));
check("a real problem that says 'found no' stays when it has a step", !!tidyItem({ text: "We found no payment for Jen's order #4K9Q2X.", todo: "Ask Jen how she paid." }, "missed"));
check("Missed and Watch need a step; Insights and Going well don't", plainProblems({ text: "Two orders are waiting." }, "concerns").includes("no thing to do") && plainProblems({ text: "Weekends sell best." }, "insights").length === 0);
check("raw action names are flagged", plainProblems({ text: "No order.pickup_ready was sent.", todo: "Tap it." }, "missed").length > 0);
check("Settings → Activity log is a fine place to send staff", plainProblems({ text: "Someone turned off gift cards.", todo: "Open Settings → Activity log to see who did it." }, "missed").length === 0);
const long = tidyItem({ text: "One. Two is here. Three is too many.", todo: "Tap this. Then tap that." }, "missed");
check("at most two sentences and one step", long && sentences(long.text).length === 2 && sentences(long.todo).length === 1, long);
const wordy = tidyItem({ text: Array.from({ length: 40 }, (_, i) => `word${i}`).join(" ") + "." }, "insights");
check(`sentences are cut to ${MAX_WORDS} words`, wordy && wordy.text.split(" ").length <= MAX_WORDS, wordy);
check("stiff words swapped", tidyItem({ text: "Verify the order prior to shipping." }, "insights").text === "Check the order before shipping.");
check("model objects read as {text, do}", JSON.stringify(asItem({ what: "A", do: "B" })) === JSON.stringify({ text: "A", todo: "B" }) && asItem({ text: "" }) === null);
check("old string briefings still show", JSON.stringify(itemsOf(["Old note", { text: "New", todo: "Do it" }])) === JSON.stringify([{ text: "Old note" }, { text: "New", todo: "Do it" }]));
check("lists keep 5 at most and no repeats", plainList(["A.", "A.", "B.", "C.", "D.", "E.", "F."], "wins").length === 5 && plainList(["A.", "A."], "wins").length === 1);
check("headline is one plain sentence", plainHeadline("Black Friday is live. Verify the match in this log.") === "Black Friday is live.");
check("button labels are short with no full stop", plainTitle("verify the remaining Venmo match for the order on the list today.") === "Check the remaining Venmo match", plainTitle("verify the remaining Venmo match for the order on the list today."));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
