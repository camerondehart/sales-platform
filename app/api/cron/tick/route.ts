import { runInvites } from "@/lib/invites";
import { NextResponse } from "next/server";
import { isAdmin } from "@/lib/auth";
import { auditSystem } from "@/lib/audit";
import { runReminders } from "@/lib/reminders";
import { runScheduledCampaigns } from "@/lib/campaignSchedule";
import { pruneTranscripts } from "@/lib/assistant/transcripts";
import { flushTraffic } from "@/lib/traffic";
import { flushVisitPlaces } from "@/lib/loginPlacesLog";
import { runNotesReview } from "@/lib/assistant/notesReview";
import { runManagerReview } from "@/lib/assistant/managerReview";
import { fixPoints } from "@/lib/loyalty";

export const dynamic = "force-dynamic";
// The manager review (once a day) may need minutes with a thinking model.
export const maxDuration = 300;

/**
 * The every-15-minutes job (vercel.json → crons). Runs whatever is due:
 * payment reminders, scheduled campaigns, and housekeeping. Each part is
 * independent and safe to repeat — nothing is ever sent twice.
 *
 * Who may call it: Vercel's scheduler (CRON_SECRET bearer when set, else the
 * cron header, off Vercel only), or a signed-in admin ("Run now"). A faked call can only make
 * due work happen a little early; it can't choose recipients or content.
 */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  const auth = req.headers.get("authorization") || "";
  // Without CRON_SECRET the faked-able header is accepted only off Vercel (local runs, tests).
  const fromCron = secret ? auth === `Bearer ${secret}` : !process.env.VERCEL && (!!req.headers.get("x-vercel-cron") || /vercel-cron/i.test(req.headers.get("user-agent") || ""));
  if (!fromCron && !(await isAdmin())) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "") || new URL(req.url).origin;
  const out: Record<string, unknown> = {};
  const failures: string[] = [];

  try {
    out.reminders = await runReminders(siteUrl);
  } catch (err) {
    failures.push(`reminders: ${err instanceof Error ? err.message : err}`);
  }
  try {
    out.campaigns = await runScheduledCampaigns(siteUrl);
  } catch (err) {
    failures.push(`campaigns: ${err instanceof Error ? err.message : err}`);
  }
  try {
    out.invites = await runInvites(siteUrl, { deadlineMs: 15_000 });
  } catch (err) {
    failures.push(`invites: ${err instanceof Error ? err.message : err}`);
  }
  // Scheduled gift cards whose send time has come.
  try {
    const { sendScheduledGiftCards } = await import("@/lib/giftCardDelivery");
    const sent = await sendScheduledGiftCards(siteUrl);
    if (sent.length) out.giftCardsSent = sent.map((c) => c.code);
  } catch (err) {
    failures.push(`gift cards: ${err instanceof Error ? err.message : err}`);
  }
  // Housekeeping once an hour is plenty.
  if (new Date().getUTCMinutes() < 15) {
    try {
      out.transcriptsPruned = await pruneTranscripts();
    } catch (err) {
      failures.push(`transcripts: ${err instanceof Error ? err.message : err}`);
    }
  }
  // The Concierge's nightly notes review (switch "Concierge learns from chats";
  // once a day, 1–5am local). Logs its own Activity entry.
  try {
    const nr = await runNotesReview({ trigger: "nightly", req, budgetMs: 200_000 });
    if (!nr.skipped) out.notesReview = nr;
  } catch (err) {
    failures.push(`notes review: ${err instanceof Error ? err.message : err}`);
  }
  // Ready-for-pickup messages a day overdue: sent automatically + staff nudged (lib/pickupReady.ts).
  try {
    const { runPickupReady } = await import("@/lib/pickupReady");
    const { getAssistantConfig } = await import("@/lib/assistant/config");
    const { staffInbox } = await import("@/lib/assistant/tools");
    const pr = await runPickupReady(staffInbox(await getAssistantConfig()), siteUrl);
    if (pr.sent.length) out.pickupReady = pr.sent;
  } catch (err) {
    failures.push(`pickup ready: ${err instanceof Error ? err.message : err}`);
  }
  // Site manager review (switch "Site manager review"; once a day, 5–8am
  // Pacific, outside the notes review's hours). Logs its own Activity entry.
  try {
    // Never both long reviews in one tick (5-minute limit): the manager waits for the next tick.
    const mr = out.notesReview ? { ok: true, skipped: "notes review ran this tick", error: undefined } : await runManagerReview({ trigger: "nightly", req, budgetMs: 200_000 });
    if (!mr.skipped) out.managerReview = { ok: mr.ok, error: mr.error };
  } catch (err) {
    failures.push(`manager review: ${err instanceof Error ? err.message : err}`);
  }
  // Loyalty points: add them to orders completed over an hour ago, and put
  // right any order whose points don't match the rule (lib/loyalty.ts).
  try {
    const pts = await fixPoints();
    if (pts.length) out.points = pts;
  } catch (err) {
    failures.push(`points: ${err instanceof Error ? err.message : err}`);
  }
  await flushTraffic(true).catch(() => {});
  await flushVisitPlaces(true).catch(() => {});

  const r = out.reminders as { sent?: number; failed?: number; expired?: number } | undefined;
  const c = out.campaigns as { sent?: number; failed?: number } | undefined;
  const iv = out.invites as { sent?: number; failed?: number } | undefined;
  const pts = out.points as Array<{ earned: number; takenBack: number }> | undefined;
  const didWork = (r && (r.sent || r.failed || r.expired)) || (c && (c.sent || c.failed)) || (iv && (iv.sent || iv.failed)) || (pts && pts.length);
  // Log runs that did something or failed; quiet runs aren't worth 96 rows a day.
  if (didWork || failures.length) {
    await auditSystem({
      action: "job.tick",
      targetType: "job",
      ok: failures.length === 0 && !(r?.failed || c?.failed),
      note: [failures.join(" · "), r ? `reminders sent ${r.sent || 0}, failed ${r.failed || 0}, expired ${r.expired || 0}` : "", c ? `campaign emails sent ${c.sent || 0}, failed ${c.failed || 0}` : "", iv && (iv.sent || iv.failed) ? `set-password invites sent ${iv.sent || 0}, failed ${iv.failed || 0}` : "", pts && pts.length ? `points: ${pts.filter((p) => p.earned).length} orders earned, ${pts.filter((p) => p.takenBack).length} taken back` : ""].filter(Boolean).join(" · "),
      after: out,
    });
  }
  return NextResponse.json({ ok: failures.length === 0, ...out, failures });
}
