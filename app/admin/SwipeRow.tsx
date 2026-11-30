"use client";

import { useRef, useState, type ReactNode } from "react";

// Swipe a row sideways ("I should be able to swipe from the
// side to delete or mark done"): drag right for Done, left for Delete. Works
// with a finger or a mouse; up-and-down scrolling still scrolls. Under the
// threshold the row springs back. Nothing is lost for good: the caller shows
// an Undo.

const START = 12; // px of sideways movement before it counts as a swipe
const FIRE = 0.32; // share of the row's width that commits the swipe

export default function SwipeRow({
  children,
  onDone,
  onDelete,
  doneLabel = "Done",
  deleteLabel = "Delete",
  className = "",
  as: Tag = "div",
}: {
  children: ReactNode;
  onDone?: () => void;
  onDelete?: () => void;
  doneLabel?: string;
  deleteLabel?: string;
  className?: string;
  as?: "div" | "li";
}) {
  const [dx, setDx] = useState(0);
  const [leaving, setLeaving] = useState<"" | "right" | "left">("");
  const g = useRef<{ x: number; y: number; id: number; on: boolean; off: boolean; w: number; d: number } | null>(null);
  const swiped = useRef(false);

  const down = (e: React.PointerEvent<HTMLElement>) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    swiped.current = false;
    g.current = { x: e.clientX, y: e.clientY, id: e.pointerId, on: false, off: false, w: e.currentTarget.offsetWidth || 300, d: 0 };
  };
  const move = (e: React.PointerEvent<HTMLElement>) => {
    const s = g.current;
    if (!s || s.off || s.id !== e.pointerId) return;
    const mx = e.clientX - s.x;
    const my = e.clientY - s.y;
    if (!s.on) {
      if (Math.abs(my) > START && Math.abs(my) > Math.abs(mx)) {
        s.off = true; // scrolling, not swiping
        return;
      }
      if (Math.abs(mx) < START) return;
      s.on = true;
      e.currentTarget.setPointerCapture?.(e.pointerId);
    }
    let d = mx;
    if (d > 0 && !onDone) d = d / 6;
    if (d < 0 && !onDelete) d = d / 6;
    s.d = d;
    setDx(d);
  };
  const up = (e: React.PointerEvent<HTMLElement>) => {
    const s = g.current;
    g.current = null;
    if (!s || !s.on) return;
    e.preventDefault();
    swiped.current = true;
    const share = s.d / s.w;
    if (share >= FIRE && onDone) finish("right", onDone);
    else if (share <= -FIRE && onDelete) finish("left", onDelete);
    else setDx(0);
  };
  const finish = (dir: "right" | "left", fn: () => void) => {
    setLeaving(dir);
    window.setTimeout(() => {
      fn();
      setLeaving("");
      setDx(0);
    }, 180);
  };
  // A swipe that ends over a button shouldn't also press it.
  const click = (e: React.MouseEvent) => {
    if (swiped.current) {
      swiped.current = false;
      e.preventDefault();
      e.stopPropagation();
    }
  };

  const showing = dx > 4 ? "done" : dx < -4 ? "delete" : "";
  return (
    <Tag className={`sw${showing ? ` sw-${showing}` : ""}${leaving ? ` sw-leave-${leaving}` : ""} ${className}`.trim()}>
      <span className="sw-under sw-under-done" aria-hidden="true">✓ {doneLabel}</span>
      <span className="sw-under sw-under-delete" aria-hidden="true">{deleteLabel} ✕</span>
      <div
        className="sw-top"
        style={dx && !leaving ? { transform: `translateX(${dx}px)`, transition: "none" } : undefined}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={() => {
          g.current = null;
          setDx(0);
        }}
        onClickCapture={click}
      >
        {children}
      </div>
    </Tag>
  );
}
