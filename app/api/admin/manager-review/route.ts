import { NextResponse } from "next/server";
import { isAdmin } from "@/lib/auth";
import { audited } from "@/lib/audit";
import { clearNote, runManagerReview, undoTweaks } from "@/lib/assistant/managerReview";
import { singleton } from "@/lib/assistant/singleton";

export const dynamic = "force-dynamic";
// Thinking models can take a few minutes; the review falls back to the backup model in time.
export const maxDuration = 300;

/** Today panel → Manager's take: "Run now", "Undo tweaks" and swiping a note away. */
async function POST_handler(req: Request) {
  if (!(await isAdmin())) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const b = (await req.json().catch(() => ({}))) as { action?: unknown; kind?: unknown; text?: unknown; how?: unknown };
  // Swipe a note: Done / Delete takes it off the card for good; undo puts it back.
  if (b.action === "clear") {
    const how = b.how === "done" || b.how === "deleted" || b.how === "undo" ? b.how : null;
    const text = typeof b.text === "string" ? b.text.slice(0, 400) : "";
    if (!how || !text || typeof b.kind !== "string") return NextResponse.json({ error: "Which note?" }, { status: 400 });
    const ok = await clearNote(b.kind, text, how);
    singleton("todayBulletin", () => ({ at: 0, body: null as unknown })).at = 0; // the Today list shows it straight away
    return ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "That note isn't on the card any more." }, { status: 400 });
  }
  if (b.action === "undo") {
    const ok = await undoTweaks();
    return ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "Nothing to undo." }, { status: 400 });
  }
  if (b.action === "run") {
    const r = await runManagerReview({ trigger: "manual", req, budgetMs: 270_000 });
    if (r.skipped) return NextResponse.json({ error: r.skipped }, { status: 400 });
    if (!r.ok) return NextResponse.json({ error: r.error || "The review didn't finish." }, { status: 502 });
    return NextResponse.json({ ok: true });
  }
  return NextResponse.json({ error: "Unknown action." }, { status: 400 });
}
export const POST = audited("manager.change", "today", POST_handler);
