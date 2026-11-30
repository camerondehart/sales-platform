import { NextResponse } from "next/server";
import { isAdmin } from "@/lib/auth";
import { isEnabled } from "@/lib/flags";
import { addDays, pacificDay, pacificMidnight } from "@/lib/periods";
import { PLACE_KINDS, summarize, type PlaceKind } from "@/lib/loginPlaces";
import { readLoginPlaces, readVisitPlaces } from "@/lib/loginPlacesLog";
import { getOrders } from "@/lib/orders";
import { isRevenue } from "@/lib/analytics";
import { getUsers } from "@/lib/users";
import { offsiteSales } from "@/lib/venmoInbox";
import { orderTown, summarizeSales, townKey } from "@/lib/salePlaces";
import { geocodeCached, nominatimUS, peekCached } from "@/lib/geocode";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

/** New towns looked up on the map per request (about one a second); the page asks again for the rest. */
const LOOKUP_BUDGET_MS = 6000;

/**
 * Sales per town (kind=sale): paid orders over the same days as
 * Analytics, placed by shipping town or the buyer's own town. Towns get their
 * map spot from sign-in/visit rows first, then the cached town lookup.
 */
async function salesPlaces(fromDay: string) {
  const from = pacificMidnight(fromDay);
  const now = Date.now();
  const [orders, users, offsite] = await Promise.all([getOrders(), getUsers().catch(() => []), offsiteSales().catch(() => [])]);
  const userById = new Map(users.map((u) => [u.id, u]));
  const soldAt = (o: { paidAt?: number; createdAt: number }) => o.paidAt || o.createdAt;
  const sales = [
    ...orders
      .filter((o) => isRevenue(o) && soldAt(o) >= from && soldAt(o) <= now)
      .map((o) => ({ town: orderTown(o, userById.get(o.userId)), total: o.total })),
    ...offsite.filter((o) => soldAt(o) >= from && soldAt(o) <= now).map((o) => ({ town: null, total: o.total })),
  ];
  const sum = summarizeSales(sales);

  // Map spots: towns people already signed in or visited from, then the town lookup cache.
  const spot = new Map<string, { lat: number; lon: number }>();
  const known = [...(await readLoginPlaces().catch(() => [])), ...(await readVisitPlaces(addDays(pacificDay(), -60)).catch(() => []))];
  for (const r of known) if (!spot.has(townKey(r))) spot.set(townKey(r), { lat: r.lat, lon: r.lon });
  const q = (t: { city: string; region: string }) => `${t.city}, ${t.region}`;
  const need = sum.towns.filter((t) => !spot.has(t.key));
  const cached = await peekCached(need.map(q), nominatimUS);
  const missing: typeof need = [];
  let notFound = 0;
  for (const t of need) {
    const p = cached.get(q(t));
    if (p) spot.set(t.key, { lat: p.lat, lon: p.lng });
    else if (p === null) notFound++;
    else missing.push(t);
  }
  // A few new towns per request, at most ~1 a second (Nominatim's rule); never throws.
  const start = Date.now();
  let pending = 0;
  for (const t of missing) {
    if (Date.now() - start > LOOKUP_BUDGET_MS) {
      pending++;
      continue;
    }
    const r = await geocodeCached(q(t), nominatimUS);
    if (r.point) spot.set(t.key, { lat: r.point.lat, lon: r.point.lng });
    else if (/Couldn't reach/.test(r.error || "")) pending++;
    else notFound++;
  }

  const places = sum.towns
    .filter((t) => spot.has(t.key))
    .map((t) => ({ key: t.key, city: t.city, region: t.region, country: t.country, ...spot.get(t.key)!, count: t.orders, revenue: t.revenue }));
  const off = sum.towns.filter((t) => !spot.has(t.key));
  return {
    total: sum.orders,
    revenue: sum.revenue,
    towns: places.length,
    places: places.slice(0, 300),
    // Not on the map: no town on the order or account (incl. off-site sales), or a town the map couldn't find yet.
    unplaced: {
      orders: sum.unplaced.orders + off.reduce((n, t) => n + t.orders, 0),
      revenue: Math.round((sum.unplaced.revenue + off.reduce((n, t) => n + t.revenue, 0)) * 100) / 100,
      noTown: sum.unplaced.orders,
      notFound,
    },
    pending,
  };
}

/** Analytics → Where people sign in: totals per rough town for the last N local days. kind=visit shows site visits, kind=sale paid orders. */
export async function GET(req: Request) {
  if (!(await isAdmin())) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (!(await isEnabled("login_map"))) return NextResponse.json({ on: false });
  const url = new URL(req.url);
  const days = Math.min(400, Math.max(1, Math.floor(Number(url.searchParams.get("days")) || 30)));
  const k = url.searchParams.get("kind") || "";
  const kind = (PLACE_KINDS as string[]).includes(k) ? (k as PlaceKind) : undefined;
  try {
    const fromDay = addDays(pacificDay(), -(days - 1));
    if (k === "sale") {
      return NextResponse.json({ on: true, days, kind: "sale", firstDay: null, ...(await salesPlaces(fromDay)) }, { headers: { "Cache-Control": "no-store" } });
    }
    const rows = kind === "visit" ? await readVisitPlaces(fromDay) : await readLoginPlaces();
    const { places, total } = summarize(rows, fromDay, kind);
    // Visits are read only for the period picked, so "since" is only known when it starts inside it.
    let firstDay = rows.reduce<string | null>((m, r) => (!m || r.day < m ? r.day : m), null);
    if (kind === "visit" && firstDay && firstDay <= fromDay) firstDay = null;
    return NextResponse.json(
      { on: true, days, kind: kind || "all", total, towns: places.length, places: places.slice(0, 300), firstDay },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    console.error("[login-places] read failed", err);
    return NextResponse.json({ error: "Couldn't load sign-in places. Try again in a moment." }, { status: 500 });
  }
}
