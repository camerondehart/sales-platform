import { escapeHtml } from "./invoiceEmail";
import { brand } from "./brand";

/**
 * The staff reply email for a "handed to the team" request (Requests screen
 * and the Concierge's propose_handoff_reply card).
 *
 * The email adds "Hi <first name>," and a sign-off itself, so a greeting or
 * sign-off already in the text (staff habit, or a Concierge draft) is taken
 * out first: each appears once.
 * A sign-off with a person's name ("Thanks,\nSam") keeps that closing and name.
 */

const GREETING_LINE = /^(hi|hello|hey|hiya|dear|good (morning|afternoon|evening))\b[^\n]{0,40}?[,!.:—-]?\s*$/i;
const GREETING_START = /^(hi|hello|hey|hiya|dear)\s+[^\s,!.\n]{1,30}( [^\s,!.\n]{1,30})?\s*[,!]\s+/i;
const CLOSING =
  /^(warmly|warm regards|warmest( wishes| regards)?|with warmth|best|best wishes|all the best|kind regards|regards|thanks|thank you|many thanks|thanks so much|cheers|sincerely|with love|love|take care|xo)\s*[,.!]?\s*$/i;
const esc = (s: string) => s.trim().toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
const TEAM = new RegExp(`^[—–-]?\\s*(the\\s+)?(${Array.from(new Set([brand.name, brand.shortName].filter(Boolean).map(esc))).join("|")})(\\s+team)?\\s*[.!]?$`, "i");

export type CleanReply = { body: string; closing?: string; signer?: string };

export function cleanReplyBody(raw: string): CleanReply {
  let lines = raw.replace(/\r\n?/g, "\n").split("\n");
  const trim = () => {
    while (lines.length && !lines[0].trim()) lines.shift();
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  };
  trim();

  // Greeting: a line of its own ("Hi Sam,"), or the start of the first line ("Hi Sam, thanks for…").
  if (lines.length > 1 && GREETING_LINE.test(lines[0].trim())) {
    lines.shift();
  } else if (lines.length) {
    const m = lines[0].match(GREETING_START);
    if (m && lines[0].length > m[0].length) {
      const rest = lines[0].slice(m[0].length);
      lines[0] = rest.charAt(0).toUpperCase() + rest.slice(1);
    }
  }
  trim();

  // Sign-off: "Warmly,\nThe <brand> team", "Thanks,\nSam", "Warmly," or "The <brand> team".
  let closing: string | undefined;
  let signer: string | undefined;
  const last = () => (lines.length ? lines[lines.length - 1].trim() : "");
  const prev = () => (lines.length > 1 ? lines[lines.length - 2].trim() : "");
  if (lines.length > 2 && CLOSING.test(prev()) && last().length <= 40 && !/[.?]$/.test(last())) {
    const name = last();
    closing = prev().replace(/\s*[,.!]?\s*$/, "");
    if (!TEAM.test(name)) signer = name.replace(/^[—–-]\s*/, "");
    lines = lines.slice(0, -2);
  } else if (lines.length > 1 && CLOSING.test(last())) {
    closing = last().replace(/\s*[,.!]?\s*$/, "");
    lines.pop();
  } else if (lines.length > 1 && TEAM.test(last())) {
    lines.pop();
  }
  trim();
  const body = lines.join("\n").trim();
  // Never return an empty body: if the text was nothing but a greeting/sign-off, send it as written.
  if (!body) return { body: raw.trim() };
  return { body, closing: signer ? closing : undefined, signer };
}

const P = "margin:0 0 16px;line-height:1.7";

/** Escaped text → paragraphs, "- " lists and **bold**. */
function bodyHtml(text: string): string {
  return text
    .split(/\n{2,}/)
    .map((block) => {
      const rows = block.split("\n");
      const fmt = (s: string) => escapeHtml(s).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
      if (rows.every((r) => /^\s*[-•*]\s+/.test(r))) {
        return `<ul style="margin:0 0 16px;padding-left:20px;line-height:1.7">${rows
          .map((r) => `<li style="margin:0 0 4px">${fmt(r.replace(/^\s*[-•*]\s+/, ""))}</li>`)
          .join("")}</ul>`;
      }
      return `<p style="${P}">${rows.map(fmt).join("<br/>")}</p>`;
    })
    .join("");
}

export function handoffReplyHtml(
  e: { name: string; summary?: string; transcript?: { role: string; content: string }[] },
  rawBody: string,
  assistantName: string
): string {
  const first = e.name.trim().split(/\s+/)[0] || "there";
  const { body, closing, signer } = cleanReplyBody(rawBody);
  // Quote what was actually passed to the team (the request summary), not the
  // customer's last chat message: that's often just "sure" or "yes please".
  const asked = e.summary?.trim() || e.transcript?.filter((m) => m.role === "user").slice(-1)[0]?.content;
  const ref = asked?.match(/\bRef\s+([A-Z0-9]{6})\b/)?.[1];
  return `<!DOCTYPE html><html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
  <body style="margin:0;font-family:'Optima','Helvetica Neue',sans-serif;background:#f9f9f8;padding:20px;color:#61676d;">
    <div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:8px;overflow:hidden;">
      <div style="background:#85ba45;padding:22px 24px;color:#ffffff;">
        <h1 style="margin:0;font-family:'Libre Baskerville',Georgia,serif;font-style:italic;font-weight:400;font-size:1.5rem;">A note from our team</h1>
        <p style="margin:8px 0 0;opacity:0.85;">${ref ? `About order ref ${ref}` : "About your request"}</p>
      </div>
      <div style="padding:26px 24px 24px;font-size:15px;">
        <p style="${P};color:#2b2f27">Hi ${escapeHtml(first)},</p>
        ${bodyHtml(body)}
        <p style="margin:22px 0 0;line-height:1.6">${escapeHtml(closing || "Warmly")},<br/><span style="font-family:'Libre Baskerville',Georgia,serif;font-style:italic;color:#2b2f27">${escapeHtml(signer || `The ${brand.shortName} team`)}</span></p>
        ${
          asked
            ? `<div style="margin-top:28px;background:#f3f6ec;border-left:3px solid #85ba45;border-radius:0 8px 8px 0;padding:14px 16px;font-size:13px;line-height:1.6;color:#5b6152">
                 <div style="font-size:11px;letter-spacing:.16em;text-transform:uppercase;color:#6fa336;font-weight:700;margin-bottom:6px">Your request to our ${escapeHtml(assistantName)}</div>
                 ${escapeHtml(asked.slice(0, 600))}
               </div>`
            : ""
        }
        <div style="margin-top:2rem;font-size:0.8rem;color:#81858b;border-top:1px solid #abaeb2;padding-top:1rem;">
          Questions? Just reply to this email.
        </div>
      </div>
    </div>
  </body></html>`;
}
