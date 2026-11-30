"use client";

import { useEffect, useMemo, useState } from "react";
import { placeLabel, type LoginKind, type PlaceSummary } from "@/lib/loginPlaces";
import { money, num } from "./charts";

// Analytics → Where people sign in (switch login_map). Draws the rough towns
// from /api/admin/login-places on a plain inline map: no map service, no
// tiles, nothing leaves the site. The outlines (app/admin/mapShapes.ts) load
// only when this card is on screen. Sign-ins / Visits switches between member,
// staff and store sign-ins and site visits (once per browser tab session).
// Sales shows paid orders per town (shipping town, else the
// buyer's own town), dots sized by $, for the same days as Analytics.

type Shapes = typeof import("./mapShapes");
type SalePlace = PlaceSummary & { revenue?: number };
type Resp =
  | { on: false }
  | {
      on: true;
      days: number;
      kind: string;
      total: number;
      towns: number;
      places: SalePlace[];
      firstDay: string | null;
      error?: string;
      // Sales only
      revenue?: number;
      unplaced?: { orders: number; revenue: number; noTown: number; notFound: number };
      pending?: number;
    };

const KINDS: Array<["" | LoginKind, string]> = [
  ["", "Everyone"],
  ["member", "Members"],
  ["staff", "Staff"],
  ["store", "Stores"],
];

// The lower 48 in map units (see project() in mapShapes.ts), used when there's nothing to fit.
const US_VIEW = { x: -985, y: -505, w: 470, h: 285 };
const ASPECT = 0.6; // height / width

function fitView(pts: Array<[number, number]>) {
  if (!pts.length) return US_VIEW;
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const [x, y] of pts) {
    x0 = Math.min(x0, x); x1 = Math.max(x1, x);
    y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  // Pad, keep at least a region's worth of map around a single town, and keep the shape.
  let w = Math.max(150, (x1 - x0) * 1.3);
  let h = Math.max(w * ASPECT, (y1 - y0) * 1.35);
  w = Math.max(w, h / ASPECT);
  h = w * ASPECT;
  w = Math.min(w, 2840);
  h = Math.min(h, 1450);
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  return { x: cx - w / 2, y: cy - h / 2, w, h };
}

const fmtDay = (ymd: string) =>
  new Date(`${ymd}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

export default function LoginMap({ days, rangeLabel }: { days: number; rangeLabel: string }) {
  const [mode, setMode] = useState<"signins" | "visits" | "sales">("signins");
  const [kind, setKind] = useState<"" | LoginKind>("");
  const visits = mode === "visits";
  const sales = mode === "sales";
  const noun = sales ? "order" : visits ? "visit" : "sign-in";
  const [retry, setRetry] = useState(0);
  const [data, setData] = useState<Resp | null>(null);
  const [err, setErr] = useState("");
  const [shapes, setShapes] = useState<Shapes | null>(null);
  const [picked, setPicked] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setErr("");
    const k = sales ? "sale" : visits ? "visit" : kind;
    fetch(`/api/admin/login-places?days=${days}${k ? `&kind=${k}` : ""}`, { cache: "no-store" })
      .then(async (r) => {
        const j = await r.json().catch(() => ({}));
        if (!live) return;
        if (!r.ok) setErr(j.error || "Couldn't load the map.");
        else {
          setData(j as Resp);
          // Sales: new towns are found on the map a few at a time; ask again for the rest.
          if (j.on && j.pending > 0 && retry < 20) setTimeout(() => live && setRetry((n) => n + 1), 1500);
        }
      })
      .catch(() => live && setErr("Couldn't load the map."));
    return () => {
      live = false;
    };
  }, [days, kind, visits, sales, retry]);

  useEffect(() => setRetry(0), [days, mode]);

  useEffect(() => {
    if (data && data.on && !shapes) import("./mapShapes").then(setShapes).catch(() => {});
  }, [data, shapes]);

  const places = data && data.on ? data.places : [];
  const view = useMemo(() => (shapes ? fitView(places.map((p) => shapes.project(p.lat, p.lon))) : US_VIEW), [places, shapes]);
  // Sales are sized and ranked by $; sign-ins and visits by count.
  const size = (p: SalePlace) => (sales ? p.revenue || 0 : p.count);
  const max = places.reduce((m, p) => Math.max(m, size(p)), 0);
  const ordersLabel = (n: number) => `${num(n)} order${n === 1 ? "" : "s"}`;

  if (data && !data.on) return null;
  if (!data && !err) return <div className="an-card an-wide lm-card"><div className="lm-skeleton" /></div>;

  const total = data && data.on ? data.total : 0;
  const firstDay = data && data.on ? data.firstDay : null;
  const sel = places.find((p) => p.key === picked) || null;
  const selParts = sel && !kind && !visits && !sales
    ? ([["member", "member"], ["staff", "staff"], ["store", "store"]] as const).filter(([k]) => sel.byKind[k]).map(([k, w]) => `${num(sel.byKind[k])} ${w}`)
    : [];
  const rMin = view.w * 0.01, rMax = view.w * 0.036;
  const radius = (c: number) => rMin + (rMax - rMin) * Math.sqrt(max ? c / max : 0);

  return (
    <div className="an-card an-wide lm-card">
      <div className="an-card-head">
        <h3>{sales ? "Where sales come from" : visits ? "Where people visit from" : "Where people sign in"}</h3>
        <div className="lm-filters">
          <div className="seg small" role="tablist" aria-label="Show">
            {([["signins", "Sign-ins"], ["visits", "Visits"], ["sales", "Sales"]] as const).map(([m, label]) => (
              <button key={m} type="button" role="tab" aria-selected={mode === m} className={mode === m ? "on" : ""} onClick={() => { setMode(m); setPicked(null); }}>
                {label}
              </button>
            ))}
          </div>
          {!visits && !sales && (
            <div className="seg small" role="tablist" aria-label="Who">
              {KINDS.map(([k, label]) => (
                <button key={k || "all"} type="button" role="tab" aria-selected={kind === k} className={kind === k ? "on" : ""} onClick={() => { setKind(k); setPicked(null); }}>
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
      {err && <div className="notice">{err}</div>}
      <div className="lm-body">
        <div className="lm-map-wrap">
          <svg
            className="lm-map"
            viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
            preserveAspectRatio="xMidYMid slice"
            role="img"
            aria-label={`Map of ${noun}s, last ${rangeLabel}`}
            onClick={() => setPicked(null)}
          >
            <rect x={view.x} y={view.y} width={view.w} height={view.h} className="lm-sea" />
            {shapes && (
              <>
                <path d={shapes.WORLD_PATH} className="lm-land" vectorEffect="non-scaling-stroke" />
                <path d={shapes.US_STATES_PATH} className="lm-states" vectorEffect="non-scaling-stroke" />
                {places
                  .slice()
                  .reverse()
                  // Smallest on top so they stay tappable; the picked town on top of all.
                  .sort((a, b) => (a.key === picked ? 1 : 0) - (b.key === picked ? 1 : 0))
                  .map((p) => {
                    const [x, y] = shapes.project(p.lat, p.lon);
                    const on = picked === p.key;
                    return (
                      <g
                        key={p.key}
                        className={`lm-dot${on ? " on" : ""}`}
                        onClick={(e) => { e.stopPropagation(); setPicked(on ? null : p.key); }}
                      >
                        <circle cx={x} cy={y} r={radius(size(p))} vectorEffect="non-scaling-stroke" />
                        <title>{sales ? `${placeLabel(p)}: ${money(p.revenue || 0)} from ${ordersLabel(p.count)}` : `${placeLabel(p)}: ${num(p.count)} ${noun}${p.count === 1 ? "" : "s"}`}</title>
                      </g>
                    );
                  })}
              </>
            )}
          </svg>
          {sel && (
            <div className="lm-tip">
              <strong>{placeLabel(sel)}</strong>
              <span>
                {sales ? `${money(sel.revenue || 0)} · ${ordersLabel(sel.count)}` : `${num(sel.count)} ${noun}${sel.count === 1 ? "" : "s"}`}
                {selParts.length > 1 ? ` · ${selParts.join(", ")}` : ""}
              </span>
            </div>
          )}
          {data && data.on && total === 0 && (
            <div className="lm-empty">
              {sales ? `No paid orders in the last ${rangeLabel}.` : `No ${noun}s noted in the last ${rangeLabel}.`}
            </div>
          )}
        </div>
        <div className="lm-side">
          {sales && data && data.on ? (
            <div className="lm-total">
              <strong>{money(data.revenue || 0)}</strong>
              <span>{ordersLabel(total)} · {num(data.towns)} town{data.towns === 1 ? "" : "s"}</span>
            </div>
          ) : (
            <div className="lm-total">
              <strong>{num(total)}</strong>
              <span>{noun}{total === 1 ? "" : "s"} · {num(data && data.on ? data.towns : 0)} town{data && data.on && data.towns === 1 ? "" : "s"}</span>
            </div>
          )}
          <ol className="lm-list">
            {places.slice(0, 8).map((p) => (
              <li key={p.key}>
                <button type="button" className={picked === p.key ? "on" : ""} onClick={() => setPicked(picked === p.key ? null : p.key)}>
                  <span className="lm-name">{placeLabel(p)}</span>
                  {sales ? (
                    <em className="lm-sale">
                      <small>{ordersLabel(p.count)}</small> {money(p.revenue || 0)}
                    </em>
                  ) : (
                    <em>{num(p.count)}</em>
                  )}
                  <i style={{ width: `${max ? Math.max(4, (size(p) / max) * 100) : 0}%` }} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ol>
          {places.length > 8 && <div className="an-muted">+ {num(places.length - 8)} more town{places.length - 8 === 1 ? "" : "s"}</div>}
          {sales && data && data.on && (data.pending || 0) > 0 && (
            <div className="an-muted lm-pending">Finding {num(data.pending || 0)} more town{data.pending === 1 ? "" : "s"} on the map…</div>
          )}
        </div>
      </div>
      {sales ? (
        <div className="an-foot">
          Paid orders (paid, shipped, picked up or completed) by the day they were paid, placed at the town on the shipping address, or the buyer&apos;s own town
          for pickups. Only the town and state are used to find it on the map, never a name or street.
          {data && data.on && data.unplaced && data.unplaced.orders > 0
            ? ` ${ordersLabel(data.unplaced.orders)} (${money(data.unplaced.revenue)}) ${data.unplaced.orders === 1 ? "isn't" : "aren't"} on the map: ${[
                data.unplaced.noTown ? `${num(data.unplaced.noTown)} with no town on the order or account (including off-site Venmo/Zelle sales)` : "",
                data.unplaced.orders - data.unplaced.noTown > 0 ? `${num(data.unplaced.orders - data.unplaced.noTown)} in a town the map couldn't find${data.pending ? " yet" : ""}` : "",
              ]
                .filter(Boolean)
                .join(", ")}.`
            : ""}
        </div>
      ) : visits ? (
        <div className="an-foot">
          Rough town of each visit&apos;s internet address (city-level, can be off by a few miles or show the provider&apos;s town), counted once per browser tab
          session. Bots, staff pages, browsers signed in to this dashboard and browsers asking not to be tracked aren&apos;t counted. Only daily totals per town are
          kept, never who visited or their internet address.
          {firstDay ? ` Noted since ${fmtDay(firstDay)}; earlier visits weren't recorded.` : total === 0 ? " Visits are noted from now on; earlier ones weren't recorded." : ""}
        </div>
      ) : (
        <div className="an-foot">
          Rough town from each sign-in&apos;s internet address (city-level, can be off by a few miles or show the provider&apos;s town). Only daily totals per town
          are kept, never who signed in or their internet address. Staff sign-ins (including staff signing in to a member or store account) show only under Staff.
          {firstDay ? ` Noted since ${fmtDay(firstDay)}; earlier sign-ins weren't recorded.` : " Sign-ins are noted from now on; earlier ones weren't recorded."}
        </div>
      )}
    </div>
  );
}
