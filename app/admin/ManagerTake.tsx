"use client";

import { useEffect, useRef, useState } from "react";
import { EVT_ASK } from "@/lib/assistant/shared";
import { brand } from "@/lib/brand";
import { itemsOf, type ManagerItem } from "@/lib/assistant/managerPlain";
import SwipeRow from "./SwipeRow";

// Today panel → "Manager's take": the site manager review's briefing
// (lib/assistant/managerReview.ts). Part of the Today panel, not a box of its
// own: the panel's one Show / Hide opens the briefing and the list together.
// Folded, it is the headline and a few counts; open, one section at a time.
// Suggestions ask the staff Concierge, which still prepares cards you confirm.
// Undo puts back today's card moves. Run now asks the manager model again.

export type Manager = {
  at: number;
  ok: boolean;
  error?: string;
  model?: string;
  wanted?: string;
  primaryError?: string;
  headline?: string;
  wins?: Array<ManagerItem | string>;
  concerns?: Array<ManagerItem | string>;
  insights?: Array<ManagerItem | string>;
  missed?: Array<ManagerItem | string>;
  actions?: Array<{ title: string; ask: string }>;
  tweaks?: Array<{ id: string; priority?: string; hide?: boolean; why: string; task?: string }>;
  undone?: boolean;
  today?: boolean;
  logEntries?: number;
  briefed?: number;
  /** Notes staff swiped away (their text). */
  cleared?: string[];
};

type Tab = "missed" | "concerns" | "insights" | "wins";
const TABS: Array<[Tab, string]> = [
  ["missed", "Missed"],
  ["concerns", "Watch"],
  ["insights", "Insights"],
  ["wins", "Going well"],
];

const short = (id?: string) => (id || "").split("/").pop() || "";
function ago(t: number): string {
  const m = Math.round((Date.now() - t) / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} hr ago`;
  return new Date(t).toLocaleString("en-US", { timeZone: brand.timezone, weekday: "short", hour: "numeric", minute: "2-digit" });
}

export default function ManagerTake({ manager, onChanged, open, onToggle }: { manager: Manager | null | undefined; onChanged: () => void; open: boolean; onToggle: () => void }) {
  const [busy, setBusy] = useState<"" | "run" | "undo">("");
  const [msg, setMsg] = useState("");
  const foldRef = useRef<HTMLDivElement>(null);
  // Folded details can't be tabbed into or read out (same as the Today list).
  useEffect(() => {
    foldRef.current?.toggleAttribute("inert", !open);
  }, [open, manager]);
  const [tab, setTab] = useState<Tab | null>(null);
  const [showMoves, setShowMoves] = useState(false);
  // Swipe a note right (Done) or left (Delete): off the card, and later reviews won't raise it again.
  const [gone, setGone] = useState<Set<string>>(new Set());
  const [back, setBack] = useState<Set<string>>(new Set()); // undone here, before the card reloads
  const [lastGone, setLastGone] = useState<{ kind: Tab; text: string; how: "done" | "deleted" } | null>(null);
  const clear = (kind: Tab, text: string, how: "done" | "deleted" | "undo") => {
    const flip = (on: boolean) => {
      const put = (prev: Set<string>, add: boolean) => {
        const next = new Set(prev);
        if (add) next.add(text);
        else next.delete(text);
        return next;
      };
      setGone((prev) => put(prev, on));
      setBack((prev) => put(prev, !on));
    };
    flip(how !== "undo");
    setLastGone(how === "undo" ? null : { kind, text, how });
    fetch("/api/admin/manager-review", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "clear", kind, text, how }) })
      .then((r) => {
        if (!r.ok) throw new Error("not saved");
      })
      .catch(() => {
        flip(how === "undo");
        setLastGone(null);
        setMsg("That didn't save. Try again.");
      });
  };

  const post = async (action: "run" | "undo") => {
    setBusy(action);
    setMsg(action === "run" ? "Looking over the whole site… up to a minute." : "");
    try {
      const r = await fetch("/api/admin/manager-review", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action }) });
      const d = await r.json().catch(() => null);
      if (!r.ok || !d) {
        throw new Error(
          d?.error ||
            (r.status === 504 || r.status === 524 ? "The review ran out of time before the model answered. Try a faster model, or press Run now again." : `The server stopped the review (error ${r.status}). Try again in a minute.`)
        );
      }
      setMsg(action === "undo" ? "Today's list is back as it was." : "");
      onChanged();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "That didn't work.");
    }
    setBusy("");
  };

  const m = manager;
  const keep = (v: Manager["missed"]) => itemsOf(v).filter((x) => gone.has(x.text) ? false : back.has(x.text) || !(m?.cleared || []).includes(x.text));
  const lists: Record<Tab, ManagerItem[]> = { missed: keep(m?.missed), concerns: keep(m?.concerns), insights: keep(m?.insights), wins: keep(m?.wins) };
  const tabs = TABS.filter(([k]) => lists[k].length > 0);
  // Missed always has a tab, so "nothing missed" is said plainly.
  const shown = TABS.filter(([k]) => k === "missed" || lists[k].length > 0);
  const active: Tab | undefined = tab && (tab === "missed" || lists[tab].length) ? tab : (tabs[0]?.[0] ?? "missed");
  const tweaks = m?.today && !m.undone ? m.tweaks || [] : [];
  const fellBack = !!(m?.ok && m.wanted && m.model && short(m.wanted) !== short(m.model));

  return (
    <div className={`mt${open ? " is-open" : ""}`} aria-label="Manager's take">
      <div className="mt-head">
        <span className="mt-mark" aria-hidden="true">✦</span>
        <button type="button" className="mt-toggle" onClick={onToggle} aria-expanded={open}>
          <span className="mt-kicker">
            Manager&apos;s take{m?.ok ? <span className="mt-when"> · {ago(m.at)}</span> : null}
          </span>
          <span className="mt-headline">
            {m?.ok ? m.headline || "Today's briefing" : m?.error ? "The last review didn't finish." : "No review yet."}
          </span>
          {!open && m?.ok && tabs.length > 0 && (
            <span className="mt-counts">
              {tabs.map(([k, label]) => (
                <span key={k} className={`mt-count mt-c-${k}`}>
                  {lists[k].length} {k === "missed" ? "missed" : k === "concerns" ? "to watch" : k === "wins" ? "going well" : lists[k].length === 1 ? "insight" : "insights"}
                </span>
              ))}
            </span>
          )}
        </button>
      </div>
      {/* No briefing yet: Run now stays in reach; otherwise it lives inside the details. */}
      {!m?.ok && (
        <div className="mt-row">
          <button type="button" className="mt-link mt-run-link" onClick={() => post("run")} disabled={!!busy}>
            <span className={busy === "run" ? "tb-spin" : ""}>↻</span> {busy === "run" ? "Reviewing…" : "Run now"}
          </button>
        </div>
      )}

      {msg && <div className="mt-msg">{msg}</div>}
      {!m?.ok && m?.error && <div className="mt-msg mt-err">{m.error}</div>}

      {m?.ok && (
        <div className={`tb-fold${open ? "" : " is-closed"}`} ref={foldRef} aria-hidden={!open}>
        <div className="tb-fold-inner">
        <div className="mt-body">
          {active && (
            <>
              <div className="mt-tabs" role="tablist">
                {shown.map(([k, label]) => (
                  <button key={k} type="button" role="tab" aria-selected={active === k} className={`mt-tab mt-c-${k}${active === k ? " on" : ""}`} onClick={() => setTab(k)}>
                    {label} <b>{lists[k].length}</b>
                  </button>
                ))}
              </div>
              <ul className={`mt-items mt-c-${active}`}>
                {lists[active].map((x) => (
                  <SwipeRow key={x.text} as="li" onDone={() => clear(active, x.text, "done")} onDelete={() => clear(active, x.text, "deleted")}>
                    {x.text}
                    {x.todo && (
                      <span className="mt-todo">
                        <b>What to do:</b> {x.todo}
                      </span>
                    )}
                  </SwipeRow>
                ))}
                {!lists[active].length && <li className="mt-none">{active === "missed" ? "Nothing missed." : "Nothing left here."}</li>}
              </ul>
              {lastGone && gone.has(lastGone.text) && (
                <div className="sw-undo" role="status">
                  <span>{lastGone.how === "done" ? "Marked done." : "Deleted."} It won&apos;t come back on later reviews.</span>
                  <button type="button" className="mt-link" onClick={() => clear(lastGone.kind, lastGone.text, "undo")}>Undo</button>
                </div>
              )}
            </>
          )}

          {m.actions && m.actions.length > 0 && (
            <div className="mt-suggest">
              <div className="mt-sub">Suggested next steps</div>
              {m.actions.map((a, i) => (
                <button key={i} type="button" className="mt-action" title="The Concierge prepares cards — nothing happens until you confirm each one" onClick={() => window.dispatchEvent(new CustomEvent(EVT_ASK, { detail: { question: a.ask } }))}>
                  <span className="mt-action-dot" aria-hidden="true">✦</span>
                  <span className="mt-action-text">{a.title}</span>
                  <span className="mt-action-go" aria-hidden="true">→</span>
                </button>
              ))}
            </div>
          )}

          {tweaks.length > 0 && (
            <div className="mt-moves">
              <span>
                Rearranged {tweaks.length} card{tweaks.length === 1 ? "" : "s"} on today&apos;s list.
              </span>
              <button type="button" className="mt-link" onClick={() => setShowMoves((v) => !v)} aria-expanded={showMoves}>
                {showMoves ? "Hide" : "See why"}
              </button>
              <button type="button" className="mt-link" onClick={() => post("undo")} disabled={!!busy}>
                {busy === "undo" ? "Undoing…" : "Undo"}
              </button>
              {showMoves && (
                <ul>
                  {tweaks.map((t, i) => (
                    <li key={i}>
                      <strong>{t.task || t.id}</strong> {t.hide ? "hidden for today" : `moved to “${t.priority}”`}
                      {t.why ? <span>. {t.why}</span> : null}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <div className="mt-row">
            <button type="button" className="mt-link mt-run-link" onClick={() => post("run")} disabled={!!busy} title="Ask the manager to look over everything again">
              <span className={busy === "run" ? "tb-spin" : ""}>↻</span> {busy === "run" ? "Reviewing…" : "Run again"}
            </button>
          </div>
          <div className="mt-foot">
            {short(m.model)}
            {m.logEntries !== undefined ? ` · read ${m.logEntries} Activity log entries` : ""}
            {m.briefed ? ` · briefed ${m.briefed} site request${m.briefed === 1 ? "" : "s"}` : ""}
          </div>
          {fellBack && (
            <div className="mt-warn-note">
              {short(m.wanted)} didn&apos;t write this{m.primaryError ? ` (${m.primaryError})` : ""}, so your backup model {short(m.model)} did. Batch models may not answer live requests; pick a regular model if this keeps happening.
            </div>
          )}
        </div>
        </div>
        </div>
      )}
    </div>
  );
}
