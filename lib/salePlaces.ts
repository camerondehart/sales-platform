/**
 * Sales on the sign-in / visit map (Analytics → Where people buy from, switch
 * `login_map`).
 *
 * Pure helpers (unit check tests/unit/sale-places.cjs); the reading side is
 * app/api/admin/login-places/route.ts (kind=sale).
 *
 * Each paid order is placed at the town on its shipping address, or for a
 * pickup / gift card order with no address, the town on the buyer's account.
 * Orders with neither (and off-site Venmo/Zelle sales) are counted as "not on
 * the map". Only town + state ever leave the site (to find the town on the
 * map, cached); never a name, street or email.
 */

export type SaleTown = { city: string; region: string; country: "US" };

type Addr = { city?: string; state?: string } | undefined | null;

/** Two-letter state from "CA", "ca", "California". Unknown = cleaned as typed (max 20). */
const STATES: Record<string, string> = {
  alabama: "AL", alaska: "AK", arizona: "AZ", arkansas: "AR", california: "CA", colorado: "CO", connecticut: "CT", delaware: "DE",
  "district of columbia": "DC", florida: "FL", georgia: "GA", hawaii: "HI", idaho: "ID", illinois: "IL", indiana: "IN", iowa: "IA",
  kansas: "KS", kentucky: "KY", louisiana: "LA", maine: "ME", maryland: "MD", massachusetts: "MA", michigan: "MI", minnesota: "MN",
  mississippi: "MS", missouri: "MO", montana: "MT", nebraska: "NE", nevada: "NV", "new hampshire": "NH", "new jersey": "NJ",
  "new mexico": "NM", "new york": "NY", "north carolina": "NC", "north dakota": "ND", ohio: "OH", oklahoma: "OK", oregon: "OR",
  pennsylvania: "PA", "rhode island": "RI", "south carolina": "SC", "south dakota": "SD", tennessee: "TN", texas: "TX", utah: "UT",
  vermont: "VT", virginia: "VA", washington: "WA", "west virginia": "WV", wisconsin: "WI", wyoming: "WY", "puerto rico": "PR",
};

export function stateCode(s: string | undefined): string {
  const t = (s || "").replace(/[^a-zA-Z .]/g, "").replace(/\./g, "").trim();
  if (!t) return "";
  if (/^[a-zA-Z]{2}$/.test(t)) return t.toUpperCase();
  return STATES[t.toLowerCase().replace(/\s+/g, " ")] || t.slice(0, 20);
}

/** "  chico " → "Chico", "SAN LUIS OBISPO" → "San Luis Obispo"; mixed case is kept as typed. */
export function cleanCity(s: string | undefined): string {
  const t = (s || "").replace(/[\u0000-\u001f<>]/g, "").replace(/\s+/g, " ").trim().slice(0, 60);
  if (!t) return "";
  if (t === t.toLowerCase() || t === t.toUpperCase()) return t.toLowerCase().replace(/(^|[\s-])\S/g, (m) => m.toUpperCase());
  return t;
}

function townOf(a: Addr): SaleTown | null {
  const city = cleanCity(a?.city);
  const region = stateCode(a?.state);
  return city && region ? { city, region, country: "US" } : null;
}

/** Where a sale goes on the map: its shipping town, else the buyer's own town, else null. */
export function orderTown(order: { shippingAddress?: Addr }, buyer?: Addr): SaleTown | null {
  return townOf(order.shippingAddress) || townOf(buyer);
}

/** Same key the sign-in/visit rows use (lib/loginPlaces.ts summarize), so towns line up across the three views. */
export const townKey = (t: { city: string; region?: string; country?: string }) => `${t.city.toLowerCase()}|${t.region || ""}|${t.country || ""}`;

export type SaleSummary = SaleTown & { key: string; orders: number; revenue: number };

/** Orders and $ per town, biggest $ first. Unplaced = orders with no town. */
export function summarizeSales(
  sales: Array<{ town: SaleTown | null; total: number }>
): { towns: SaleSummary[]; orders: number; revenue: number; unplaced: { orders: number; revenue: number } } {
  const map = new Map<string, SaleSummary>();
  const unplaced = { orders: 0, revenue: 0 };
  let orders = 0, revenue = 0;
  for (const s of sales) {
    const total = Number.isFinite(s.total) ? s.total : 0;
    orders += 1;
    revenue += total;
    if (!s.town) {
      unplaced.orders += 1;
      unplaced.revenue += total;
      continue;
    }
    const key = townKey(s.town);
    const t = map.get(key) || { ...s.town, key, orders: 0, revenue: 0 };
    t.orders += 1;
    t.revenue += total;
    map.set(key, t);
  }
  const round = (n: number) => Math.round(n * 100) / 100;
  const towns = Array.from(map.values())
    .map((t) => ({ ...t, revenue: round(t.revenue) }))
    .sort((a, b) => b.revenue - a.revenue || b.orders - a.orders || a.city.localeCompare(b.city));
  return { towns, orders, revenue: round(revenue), unplaced: { orders: unplaced.orders, revenue: round(unplaced.revenue) } };
}
