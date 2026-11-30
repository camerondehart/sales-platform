// Sales on the visit map (lib/salePlaces.ts). Run: node tests/unit/sale-places.cjs
const path = require("path"), fs = require("fs");
const repo = path.resolve(__dirname, "../..");
const ts = require(path.join(repo, "node_modules/typescript"));
const js = ts.transpileModule(fs.readFileSync(path.join(repo, "lib/salePlaces.ts"), "utf8"), { compilerOptions: { module: 1, target: 7 } }).outputText;
const mod = { exports: {} };
new Function("module", "exports", "require", js)(mod, mod.exports, require);
const { orderTown, summarizeSales, stateCode, cleanCity, townKey } = mod.exports;
let pass = 0, fail = 0;
const check = (name, ok, d) => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : "  -> " + JSON.stringify(d)}`); };

check("state names and codes read the same", stateCode("California") === "CA" && stateCode("ca") === "CA" && stateCode(" N.Y. ") === "NY" && stateCode("new  york") === "NY", [stateCode("California"), stateCode(" N.Y. ")]);
check("all-caps / lower-case towns are tidied, mixed case kept", cleanCity(" chico ") === "Chico" && cleanCity("SAN LUIS OBISPO") === "San Luis Obispo" && cleanCity("McKinleyville") === "McKinleyville" && cleanCity("winston-salem") === "Winston-Salem");
check("markup stripped from the town", !/[<>]/.test(cleanCity("<b>Chico</b>")));
const ship = orderTown({ shippingAddress: { city: "chico", state: "California", addressLine1: "1 Main" } }, { city: "Fresno", state: "CA" });
check("shipping town wins over the buyer's own", JSON.stringify(ship) === JSON.stringify({ city: "Chico", region: "CA", country: "US" }), ship);
check("only town, state and country are kept (no street)", ship && Object.keys(ship).sort().join() === "city,country,region", ship);
const pick = orderTown({}, { city: "Fresno", state: "CA" });
check("pickup uses the buyer's own town", pick && pick.city === "Fresno", pick);
check("no town anywhere = not on the map", orderTown({}, undefined) === null && orderTown({ shippingAddress: { city: "Chico", state: "" } }, null) === null);
check("town key matches the sign-in rows", townKey({ city: "Chico", region: "CA", country: "US" }) === "chico|CA|US");

const s = summarizeSales([
  { town: { city: "Chico", region: "CA", country: "US" }, total: 100 },
  { town: { city: "Chico", region: "CA", country: "US" }, total: 50.1 },
  { town: { city: "Fresno", region: "CA", country: "US" }, total: 300 },
  { town: { city: "Reno", region: "NV", country: "US" }, total: 20 },
  { town: { city: "Elko", region: "NV", country: "US" }, total: 20 },
  { town: null, total: 34.99 },
]);
check("orders and $ add up per town", s.towns.find((t) => t.city === "Chico").orders === 2 && s.towns.find((t) => t.city === "Chico").revenue === 150.1, s.towns);
check("biggest $ first, ties by name", s.towns.map((t) => t.city).join() === "Fresno,Chico,Elko,Reno", s.towns.map((t) => t.city));
check("totals include orders not on the map", s.orders === 6 && s.revenue === 525.09 && s.unplaced.orders === 1 && s.unplaced.revenue === 34.99, s);
check("nothing = zeros", JSON.stringify(summarizeSales([])) === JSON.stringify({ towns: [], orders: 0, revenue: 0, unplaced: { orders: 0, revenue: 0 } }));

console.log(`\n${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
