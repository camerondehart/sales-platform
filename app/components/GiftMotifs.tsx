import type { ReactNode } from "react";
import type { Motif } from "@/lib/giftDesign";

// Hand-drawn pieces for custom gift card designs, in the
// same simple, soft style as the four house cards' art (GiftCardArt.tsx).
// Each is drawn around (0, 0), about 40 units across, in one colour `c`
// with white highlights. The Concierge only picks which ones go where.

export function motifShape(m: Motif, c: string): ReactNode {
  const hi = { fill: "#fff", opacity: 0.55 };
  const line = { fill: "none", stroke: c, strokeWidth: 1.6, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  switch (m) {
    case "balloon":
      return (
        <>
          <path d="M0 22 q-4 10 2 22" {...line} strokeWidth={1} opacity={0.8} />
          <ellipse cx="0" cy="-4" rx="15" ry="19" fill={c} />
          <ellipse cx="-5" cy="-10" rx="3.5" ry="6" {...hi} />
          <path d="M-3 15 l3 5 l3 -5 z" fill={c} />
        </>
      );
    case "ornament":
      return (
        <>
          <line x1="0" y1="-22" x2="0" y2="-12" stroke={c} strokeWidth="1" />
          <rect x="-4" y="-13" width="8" height="5" rx="1" fill={c} opacity="0.85" />
          <circle cx="0" cy="4" r="13" fill={c} />
          <circle cx="-4" cy="0" r="3.5" {...hi} />
        </>
      );
    case "star":
      return <path d="M0 -19 L5.6 -6 L19 -5.8 L8.6 3.4 L11.8 17 L0 9.6 L-11.8 17 L-8.6 3.4 L-19 -5.8 L-5.6 -6 Z" fill={c} strokeLinejoin="round" />;
    case "sparkle":
      return <path d="M0 -18 l4.5 13.5 l13.5 4.5 l-13.5 4.5 l-4.5 13.5 l-4.5 -13.5 l-13.5 -4.5 l13.5 -4.5 z" fill={c} />;
    case "flower":
      return (
        <>
          {[0, 72, 144, 216, 288].map((a) => (
            <ellipse key={a} cx="0" cy="-10" rx="7" ry="11" fill={c} fillOpacity="0.9" transform={`rotate(${a})`} />
          ))}
          <circle r="5.5" fill="#f3d38a" />
        </>
      );
    case "sprig":
      return (
        <g {...line}>
          <path d="M-4 20 C 0 6, 2 -6, 8 -20" />
          <path d="M-1 6 c -8 -2 -12 -8 -12 -14 c 7 1 11 7 12 14 z" fill={c} fillOpacity="0.35" />
          <path d="M3 -6 c 8 -1 12 -6 13 -12 c -7 0 -12 5 -13 12 z" fill={c} fillOpacity="0.35" />
          <path d="M-3 14 c 7 0 11 -4 13 -9 c -6 -1 -11 3 -13 9 z" fill={c} fillOpacity="0.35" />
        </g>
      );
    case "fern":
      return (
        <g {...line} strokeWidth={1.3}>
          <path d="M-14 20 C -6 6, 4 -8, 16 -20" />
          {[0, 1, 2, 3, 4, 5].map((i) => {
            const t = (i + 0.5) / 6;
            const x = -14 + 30 * t;
            const y = 20 - 40 * t;
            const L = 11 - i * 1.2;
            return <path key={i} d={`M${x.toFixed(1)} ${y.toFixed(1)} l-${L.toFixed(1)} -${(L * 0.3).toFixed(1)} M${x.toFixed(1)} ${y.toFixed(1)} l${(L * 0.5).toFixed(1)} ${(L * 0.8).toFixed(1)}`} />;
          })}
        </g>
      );
    case "mushroom":
      return (
        <>
          <path d="M0 20 q2 -12 -1 -20" stroke={c} strokeWidth="7" strokeLinecap="round" fill="none" opacity="0.95" />
          <path d="M-18 2 q18 -30 36 0 q-18 -6 -36 0 z" fill={c} />
          <circle cx="-5" cy="-8" r="2.6" fill="#85ba45" opacity="0.6" />
          <circle cx="6" cy="-11" r="2" fill="#85ba45" opacity="0.6" />
        </>
      );
    case "heart":
      return (
        <>
          <path d="M0 16 C -22 2, -18 -18, -6 -16 C -2 -15, 0 -11, 0 -9 C 0 -11, 2 -15, 6 -16 C 18 -18, 22 2, 0 16 Z" fill={c} />
          <ellipse cx="-8" cy="-8" rx="3" ry="4.5" {...hi} transform="rotate(-30 -8 -8)" />
        </>
      );
    case "moon":
      return (
        <>
          <path d="M6 -18 A 18 18 0 1 0 14 12 A 14 14 0 1 1 6 -18 Z" fill={c} />
          <circle cx="-6" cy="2" r="2" fill="#fff" opacity="0.35" />
          <circle cx="-2" cy="10" r="1.4" fill="#fff" opacity="0.35" />
        </>
      );
    case "sun":
      return (
        <>
          <g stroke={c} strokeWidth="2" strokeLinecap="round" opacity="0.85">
            {[0, 45, 90, 135, 180, 225, 270, 315].map((a) => (
              <line key={a} x1="0" y1="-15" x2="0" y2="-20" transform={`rotate(${a})`} />
            ))}
          </g>
          <circle r="11" fill={c} />
          <circle cx="-3.5" cy="-3.5" r="3" {...hi} />
        </>
      );
    case "cloud":
      return <path d="M-18 8 q-2 -10 8 -11 q2 -10 12 -8 q8 -6 14 2 q8 0 6 9 q4 8 -6 8 l-28 0 q-8 0 -6 0 z" fill={c} opacity="0.92" />;
    case "wave":
      return (
        <g {...line} strokeWidth={2}>
          <path d="M-22 -4 q5.5 -7 11 0 t11 0 t11 0 t11 0" />
          <path d="M-22 4 q5.5 -7 11 0 t11 0 t11 0 t11 0" opacity="0.75" />
          <path d="M-22 12 q5.5 -7 11 0 t11 0 t11 0 t11 0" opacity="0.5" />
        </g>
      );
    case "mountain":
      return (
        <>
          <path d="M-22 16 L-8 -6 L0 4 L8 -14 L22 16 Z" fill={c} opacity="0.9" />
          <path d="M4 -7 L8 -14 L12 -7 L9 -9 L7 -6 Z" fill="#fff" opacity="0.8" />
        </>
      );
    case "pine":
      return (
        <>
          <rect x="-2" y="12" width="4" height="8" fill={c} opacity="0.7" />
          <path d="M0 -20 L10 -6 L5 -6 L13 4 L7 4 L15 14 L-15 14 L-7 4 L-13 4 L-5 -6 L-10 -6 Z" fill={c} />
        </>
      );
    case "gift":
      return (
        <>
          <rect x="-14" y="-6" width="28" height="22" rx="2" fill={c} />
          <rect x="-16" y="-11" width="32" height="7" rx="2" fill={c} />
          <rect x="-2.5" y="-11" width="5" height="27" fill="#fff" opacity="0.6" />
          <path d="M0 -11 c -4 -9 -14 -8 -10 -2 z M0 -11 c 4 -9 14 -8 10 -2 z" fill="#fff" opacity="0.75" />
        </>
      );
    case "cake":
      return (
        <>
          <rect x="-15" y="-2" width="30" height="18" rx="3" fill={c} />
          <path d="M-15 3 q3.75 4 7.5 0 t7.5 0 t7.5 0 t7.5 0" fill="none" stroke="#fff" strokeWidth="1.6" opacity="0.7" />
          <rect x="-1.5" y="-13" width="3" height="11" rx="1" fill={c} opacity="0.8" />
          <path d="M0 -21 q4 4 0 7 q-4 -3 0 -7 z" fill="#f3d38a" />
        </>
      );
    case "cup":
      return (
        <>
          <path d="M-6 -12 q3 -4 0 -8 M2 -12 q3 -4 0 -8" {...line} strokeWidth={1.2} opacity="0.7" />
          <path d="M-14 -6 L14 -6 L11 14 Q0 18 -11 14 Z" fill={c} />
          <path d="M14 -2 q8 0 7 6 q-1 6 -9 6" fill="none" stroke={c} strokeWidth="2.5" />
          <rect x="-10" y="-3" width="4" height="10" rx="2" {...hi} />
        </>
      );
    case "note":
      return (
        <>
          <path d="M-4 10 L-4 -16 L14 -20 L14 6" fill="none" stroke={c} strokeWidth="2.4" strokeLinejoin="round" />
          <ellipse cx="-9" cy="11" rx="6" ry="4.5" fill={c} transform="rotate(-20 -9 11)" />
          <ellipse cx="9" cy="7" rx="6" ry="4.5" fill={c} transform="rotate(-20 9 7)" />
        </>
      );
    case "paw":
      return (
        <>
          <ellipse cx="0" cy="7" rx="10" ry="8.5" fill={c} />
          <ellipse cx="-11" cy="-5" rx="4" ry="5.5" fill={c} />
          <ellipse cx="-4" cy="-13" rx="4" ry="5.5" fill={c} />
          <ellipse cx="4" cy="-13" rx="4" ry="5.5" fill={c} />
          <ellipse cx="11" cy="-5" rx="4" ry="5.5" fill={c} />
        </>
      );
    case "butterfly":
      return (
        <>
          <path d="M0 0 C -6 -20, -24 -18, -18 -4 C -16 2, -6 2, 0 0 Z" fill={c} />
          <path d="M0 0 C 6 -20, 24 -18, 18 -4 C 16 2, 6 2, 0 0 Z" fill={c} />
          <path d="M0 0 C -4 10, -16 16, -14 6 C -12 2, -4 1, 0 0 Z" fill={c} opacity="0.8" />
          <path d="M0 0 C 4 10, 16 16, 14 6 C 12 2, 4 1, 0 0 Z" fill={c} opacity="0.8" />
          <ellipse cx="-10" cy="-8" rx="3" ry="4" {...hi} />
          <ellipse cx="10" cy="-8" rx="3" ry="4" {...hi} />
          <path d="M0 -6 L0 9 M0 -6 q-3 -6 -6 -8 M0 -6 q3 -6 6 -8" stroke={c} strokeWidth="1.4" fill="none" strokeLinecap="round" />
        </>
      );
    case "snowflake":
      return (
        <g stroke={c} strokeWidth="1.8" strokeLinecap="round" fill="none">
          {[0, 60, 120].map((a) => (
            <g key={a} transform={`rotate(${a})`}>
              <line x1="0" y1="-18" x2="0" y2="18" />
              <path d="M-5 -14 L0 -9 L5 -14 M-5 14 L0 9 L5 14" />
            </g>
          ))}
        </g>
      );
    case "feather":
      return (
        <>
          <path d="M-12 18 C -10 0, 0 -16, 14 -20 C 14 -6, 4 10, -12 18 Z" fill={c} opacity="0.9" />
          <path d="M-14 22 C -6 8, 4 -6, 12 -17" fill="none" stroke="#fff" strokeWidth="1.2" opacity="0.7" />
        </>
      );
    case "crystal":
      return (
        <>
          <path d="M0 -20 L11 -6 L6 18 L-6 18 L-11 -6 Z" fill={c} />
          <path d="M0 -20 L4 -6 L0 18 L-4 -6 Z" fill="#fff" opacity="0.35" />
          <path d="M-11 -6 L11 -6" stroke="#fff" strokeWidth="1" opacity="0.5" />
        </>
      );
    case "leaf":
      return (
        <>
          <path d="M-16 16 C -18 -6, 0 -18, 18 -18 C 18 2, 4 18, -16 16 Z" fill={c} />
          <path d="M-16 16 C -4 4, 6 -6, 14 -14" fill="none" stroke="#fff" strokeWidth="1.2" opacity="0.6" />
        </>
      );
    case "bubble":
      return (
        <>
          <circle r="14" fill={c} fillOpacity="0.25" stroke={c} strokeWidth="1.6" />
          <path d="M-8 -4 a 9 9 0 0 1 6 -6" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" opacity="0.8" />
        </>
      );
    case "shell":
      return (
        <>
          <path d="M0 16 L-17 -2 Q-12 -18 0 -18 Q12 -18 17 -2 Z" fill={c} />
          <g stroke="#fff" strokeWidth="1.1" opacity="0.6" fill="none">
            <path d="M0 16 L-10 -14 M0 16 L-3 -18 M0 16 L4 -18 M0 16 L11 -13" />
          </g>
          <rect x="-5" y="13" width="10" height="5" rx="2" fill={c} />
        </>
      );
    case "bee":
      return (
        <>
          <ellipse cx="-5" cy="-10" rx="7" ry="9" fill="#fff" opacity="0.6" transform="rotate(-25 -5 -10)" />
          <ellipse cx="6" cy="-10" rx="7" ry="9" fill="#fff" opacity="0.6" transform="rotate(25 6 -10)" />
          <ellipse cx="0" cy="3" rx="13" ry="10" fill={c} />
          <path d="M-5 -6 L-5 12 M3 -6 L3 12" stroke="#3a2a30" strokeWidth="3" opacity="0.55" />
        </>
      );
    case "rainbow":
      return (
        <g fill="none" strokeLinecap="round">
          <path d="M-20 12 A 20 20 0 0 1 20 12" stroke={c} strokeWidth="4" />
          <path d="M-14 12 A 14 14 0 0 1 14 12" stroke="#fff" strokeWidth="4" opacity="0.7" />
          <path d="M-8 12 A 8 8 0 0 1 8 12" stroke={c} strokeWidth="4" opacity="0.7" />
        </g>
      );
    case "cactus":
      return (
        <>
          <rect x="-5" y="-20" width="10" height="38" rx="5" fill={c} />
          <path d="M-5 2 h-6 a4 4 0 0 1 -4 -4 v-8" fill="none" stroke={c} strokeWidth="7" strokeLinecap="round" />
          <path d="M5 -4 h6 a4 4 0 0 0 4 -4 v-6" fill="none" stroke={c} strokeWidth="7" strokeLinecap="round" />
          <path d="M-1 -14 v4 M2 -2 v4 M-2 8 v4" stroke="#fff" strokeWidth="1.2" opacity="0.6" />
        </>
      );
    case "anchor":
      return (
        <g {...line} strokeWidth={2.6}>
          <circle cx="0" cy="-15" r="4" />
          <path d="M0 -11 V 18 M-8 -5 H 8 M-16 6 Q -14 18 0 18 Q 14 18 16 6" />
        </g>
      );
    case "tent":
      return (
        <>
          <path d="M-20 16 L0 -18 L20 16 Z" fill={c} />
          <path d="M0 -18 L-6 16 L6 16 Z" fill="#fff" opacity="0.45" />
          <path d="M0 -18 L-3 -22 M0 -18 L3 -22" stroke={c} strokeWidth="1.5" strokeLinecap="round" />
        </>
      );
    case "campfire":
      return (
        <>
          <path d="M-14 16 L14 10 M-14 10 L14 16" stroke={c} strokeWidth="4" strokeLinecap="round" opacity="0.75" />
          <path d="M0 -18 C 10 -6, 12 2, 6 10 C 2 14, -2 14, -6 10 C -12 2, -6 -6, 0 -18 Z" fill={c} />
          <path d="M0 -4 C 4 2, 4 6, 2 9 C 0 10, -1 10, -2 9 C -4 6, -3 2, 0 -4 Z" fill="#fff4cf" />
        </>
      );
    case "book":
      return (
        <>
          <path d="M0 -10 C -8 -16, -16 -15, -20 -13 L-20 14 C -14 12, -6 12, 0 16 Z" fill={c} />
          <path d="M0 -10 C 8 -16, 16 -15, 20 -13 L20 14 C 14 12, 6 12, 0 16 Z" fill={c} opacity="0.85" />
          <path d="M-15 -6 q6 -2 11 1 M-15 0 q6 -2 11 1 M5 -5 q6 -3 11 -1" stroke="#fff" strokeWidth="1.1" opacity="0.6" fill="none" />
        </>
      );
    case "candle":
      return (
        <>
          <rect x="-7" y="-4" width="14" height="22" rx="2" fill={c} />
          <path d="M0 -6 v-3" stroke={c} strokeWidth="1.4" />
          <path d="M0 -21 q6 6 0 11 q-6 -5 0 -11 z" fill="#f3d38a" />
          <rect x="-4" y="0" width="3" height="12" rx="1.5" {...hi} />
        </>
      );
    case "clover":
      return (
        <>
          {[0, 90, 180, 270].map((a) => (
            <path key={a} d="M0 0 C -10 -4, -10 -16, -2 -14 C 0 -18, 8 -16, 4 -8 Z" fill={c} transform={`rotate(${a})`} />
          ))}
          <path d="M0 0 q4 12 10 18" stroke={c} strokeWidth="2" fill="none" strokeLinecap="round" />
        </>
      );
    case "acorn":
      return (
        <>
          <path d="M-11 -2 Q -11 18 0 20 Q 11 18 11 -2 Z" fill={c} opacity="0.85" />
          <path d="M-14 -2 Q -14 -14 0 -14 Q 14 -14 14 -2 Z" fill={c} />
          <path d="M0 -14 q1 -5 4 -7" stroke={c} strokeWidth="2" fill="none" strokeLinecap="round" />
          <ellipse cx="-4" cy="6" rx="2.5" ry="5" {...hi} />
        </>
      );
    case "pumpkin":
      return (
        <>
          <ellipse cx="-8" cy="4" rx="9" ry="13" fill={c} />
          <ellipse cx="8" cy="4" rx="9" ry="13" fill={c} />
          <ellipse cx="0" cy="4" rx="8" ry="14" fill={c} />
          <path d="M0 -10 q1 -6 5 -9" stroke="#85ba45" strokeWidth="3" fill="none" strokeLinecap="round" />
          <path d="M-8 -4 q-2 8 0 16 M8 -4 q2 8 0 16" stroke="#fff" strokeWidth="1" opacity="0.4" fill="none" />
        </>
      );
    case "strawberry":
      return (
        <>
          <path d="M0 20 C -16 8, -16 -10, 0 -10 C 16 -10, 16 8, 0 20 Z" fill={c} />
          <path d="M-10 -10 L-4 -14 L0 -20 L4 -14 L10 -10 L4 -9 L0 -12 L-4 -9 Z" fill="#85ba45" />
          {[[-6, -2], [4, -3], [-2, 6], [6, 6], [0, 13]].map(([x, y], i) => (
            <ellipse key={i} cx={x} cy={y} rx="1" ry="1.6" fill="#fff" opacity="0.75" />
          ))}
        </>
      );
    case "icecream":
      return (
        <>
          <path d="M-10 0 L0 22 L10 0 Z" fill="#f3d38a" />
          <path d="M-6 4 l10 8 M-2 0 l9 7" stroke="#fff" strokeWidth="1" opacity="0.5" />
          <circle cx="0" cy="-8" r="11" fill={c} />
          <circle cx="-4" cy="-12" r="3" {...hi} />
        </>
      );
    case "plane":
      return (
        <>
          <path d="M-20 2 L20 -8 L-4 6 L-2 16 L-8 8 L-16 10 Z" fill={c} />
          <path d="M20 -8 L-4 6 L-20 2 Z" fill="#fff" opacity="0.35" />
          <path d="M-22 12 q-6 2 -12 0" stroke={c} strokeWidth="1.2" strokeDasharray="2 3" fill="none" opacity="0.7" />
        </>
      );
    case "palm":
      return (
        <>
          <path d="M2 20 Q 4 2 -2 -10" stroke={c} strokeWidth="4" fill="none" strokeLinecap="round" />
          {[-150, -110, -60, -20, 20].map((a) => (
            <path key={a} d="M0 0 Q 8 -6 18 -2 Q 8 -2 0 0 Z" fill={c} transform={`translate(-2 -10) rotate(${a})`} />
          ))}
        </>
      );
    case "bow":
      return (
        <>
          <path d="M0 0 C -6 -12, -20 -14, -18 -2 C -17 6, -6 4, 0 0 Z" fill={c} />
          <path d="M0 0 C 6 -12, 20 -14, 18 -2 C 17 6, 6 4, 0 0 Z" fill={c} />
          <path d="M-2 2 L-10 18 L-5 16 L-3 20 Z M2 2 L10 18 L5 16 L3 20 Z" fill={c} opacity="0.85" />
          <circle r="4" fill={c} />
          <ellipse cx="-10" cy="-5" rx="2.5" ry="3.5" {...hi} />
        </>
      );
    case "kite":
      return (
        <>
          <path d="M0 -20 L12 -2 L0 12 L-12 -2 Z" fill={c} />
          <path d="M0 -20 L0 12 M-12 -2 L12 -2" stroke="#fff" strokeWidth="1" opacity="0.6" />
          <path d="M0 12 q-4 6 0 10 q4 4 0 8" stroke={c} strokeWidth="1.2" fill="none" />
        </>
      );
    case "sailboat":
      return (
        <>
          <path d="M2 -20 L2 6 L18 6 Z" fill={c} />
          <path d="M-1 -14 L-1 6 L-14 6 Z" fill={c} opacity="0.75" />
          <path d="M-18 10 L18 10 L12 18 L-12 18 Z" fill={c} />
          <path d="M-22 21 q5.5 -4 11 0 t11 0 t11 0 t11 0" fill="none" stroke={c} strokeWidth="1.2" opacity="0.6" />
        </>
      );
    case "planet":
      return (
        <>
          <circle r="11" fill={c} />
          <ellipse rx="20" ry="5" fill="none" stroke={c} strokeWidth="2" transform="rotate(-18)" opacity="0.85" />
          <circle cx="-3.5" cy="-4" r="3" {...hi} />
        </>
      );
  }
}
