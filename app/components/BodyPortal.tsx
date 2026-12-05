"use client";

import { useEffect, useState, type ReactNode } from "react";
// react-dom ships without its own types here (@types/react-dom isn't installed); createPortal is all we use.
// @ts-expect-error no type declarations for react-dom
import { createPortal } from "react-dom";

/**
 * Draws pop-ups (cart drawer, product window, checkout) straight into <body>.
 * The public shop is also embedded in the home page, /join and ambassador
 * pages inside sections that make their own layer (`.home-shop` has z-index 1),
 * so a pop-up drawn in place sat UNDER the page footer and the Concierge button
 *. From <body>
 * their own z-index always wins.
 */
export default function BodyPortal({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  if (!ready) return null;
  return createPortal(children, document.body);
}
