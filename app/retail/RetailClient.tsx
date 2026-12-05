"use client";

import { useState, useMemo, useEffect } from "react";
import type { Product } from "@/lib/storage";
import { parsePrice, effectivePrice, onSale, promoLabel, asCash, CAP_NOTE } from "@/lib/pricing";
import { priceCart, nextBundleHint, type AppliedBundle, type Bundle } from "@/lib/bundles";
import { ProductFlags, PriceTag, RestockNote } from "@/app/components/ProductPrice";
import FormattedDescription from "@/app/components/FormattedDescription";
import ProductVideo, { useProductDeepLink } from "@/app/components/ProductVideo";
import { useChatShopBridge } from "@/app/components/assistant/shopBridge";
import { track, sessionCampaign } from "@/lib/track";
import { AskAboutProduct, AskAssistantLink } from "@/app/components/assistant/AskAssistant";
import { brand } from "@/lib/brand";
import StoreHint from "@/app/components/StoreHint";
import SiteNav from "@/app/components/SiteNav";
import NavIcon from "@/app/components/NavIcon";
import { ambassadorRef } from "@/lib/ambassadorRef";
import { PICKUP_ADDRESS, PICKUP_WHERE } from "@/lib/pickup";
import CardPayButton from "@/app/components/CardPayButton";
import BuyNowCard from "@/app/components/BuyNowCard";
import GiftCardArt from "@/app/components/GiftCardArt";
import BodyPortal from "@/app/components/BodyPortal";
import { giftMoney, GIFT_MIN } from "@/lib/giftCardRules";

type CartItem = { productId: string; quantity: number };
const CART_KEY = "fp_retail_cart_v1";
const SHIPPING_FLAT = 10;

/**
 * The public shop.
 *
 * `embedded` renders just the shopping part — controls, grid, cart and
 * modals — without the page header, intro or footer. The homepage uses that
 * to place the shop underneath the sign-in hero without duplicating any of
 * the cart logic.
 */
export default function RetailClient({
  products,
  embedded = false,
  stores = false,
  featuredIds,
  intro,
  pickedBy,
  outro,
  pickup = false,
  memberPicks,
  signInNext,
  ambassadorId,
  giftTile = false,
  cardPay = false,
}: {
  /** card_payments switch + Stripe keys (lib/shopCard.ts): Buy now by card / Apple Pay on each card and in the cart. */
  cardPay?: boolean;
  products: Product[];
  /** Products tab "Show gift cards in the shop" (settings giftCardTile + gift_cards switch): a Gift card box at the end of the grid. */
  giftTile?: boolean;
  embedded?: boolean;
  /** Store locator switch is on: show "Find us in stores" in the top nav. */
  stores?: boolean;
  /** Ambassador pages: show only these products, in this order (the cart still knows every public product). */
  featuredIds?: string[];
  /** Ambassador pages: replaces the shop's intro. */
  intro?: React.ReactNode;
  /** Ambassador pages: their first name, for a "Toni's pick" ribbon on each featured card. */
  pickedBy?: string;
  /** Ambassador pages: shown under the products (the gentle membership card). */
  outro?: React.ReactNode;
  /** cash_pickup switch: Local pickup (invoice or cash at pickup) in checkout. */
  pickup?: boolean;
  /**
   * Ambassador pages: members-only picks, keyed by their entry in featuredIds. A product for a
   * signed-in member (a real card that opens it in the members' shop); null for everyone else
   * (a locked card: the server never sends its name, photo or price).
   */
  memberPicks?: Record<string, Product | null>;
  /** Ambassador pages: where "Sign in to see" brings them back to (their page). */
  signInNext?: string;
  /** Ambassador pages (not staff previews): product views here count toward their panel. */
  ambassadorId?: string;
}) {
  const [cart, setCart] = useState<CartItem[]>([]);
  // Phone layout: two per row by default, one per row if they prefer.
  const [oneUp, setOneUp] = useState(false);
  useEffect(() => {
    try { setOneUp(localStorage.getItem("collective_grid_oneup") === "1"); } catch {}
  }, []);
  function toggleOneUp() {
    setOneUp((v) => {
      const next = !v;
      try { localStorage.setItem("collective_grid_oneup", next ? "1" : "0"); } catch {}
      return next;
    });
  }

  const [cartOpen, setCartOpen] = useState(false);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [selected, setSelected] = useState<Product | null>(null);
  // Printed product QR codes land here as ?product=<id>.
  useProductDeepLink(products, setSelected);
  useEffect(() => {
    if (selected) track("product_view", { id: selected.id, ...(ambassadorId ? { amb: ambassadorId } : {}) });
  }, [selected, ambassadorId]);
  useEffect(() => {
    if (cartOpen) track("cart_open");
  }, [cartOpen]);
  useEffect(() => {
    if (checkoutOpen) track("checkout_open", { shop: "public" });
  }, [checkoutOpen]);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(CART_KEY);
      if (raw) setCart(JSON.parse(raw));
    } catch {}
  }, []);

  function persist(next: CartItem[]) {
    setCart(next);
    try { localStorage.setItem(CART_KEY, JSON.stringify(next)); } catch {}
  }

  function addToCart(productId: string, openDrawer = true) {
    track("add_to_cart", { id: productId });
    const next = [...cart];
    const found = next.find((i) => i.productId === productId);
    if (found) found.quantity += 1;
    else next.push({ productId, quantity: 1 });
    persist(next);
    if (openDrawer) setCartOpen(true);
  }

  // The Concierge's product cards add to this cart (quietly — the chat shows
  // "Added") and open these pop-ups.
  useChatShopBridge({
    shop: "public",
    products,
    add: (id) => addToCart(id, false),
    view: (p) => setSelected(p),
    openCart: () => setCartOpen(true),
  });

  function setQty(productId: string, quantity: number) {
    if (quantity < 1) return persist(cart.filter((i) => i.productId !== productId));
    persist(cart.map((i) => (i.productId === productId ? { ...i, quantity } : i)));
  }

  const productMap = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  // The grid in featured order, members-only picks in their place.
  const tiles = useMemo(
    () =>
      featuredIds
        ? featuredIds
            .map((id) => (memberPicks && id in memberPicks ? { key: id, member: true as const, product: memberPicks[id] } : { key: id, member: false as const, product: productMap.get(id) || null }))
            .filter((t) => t.member || t.product)
        : products.map((p) => ({ key: p.id, member: false as const, product: p as Product | null })),
    [featuredIds, memberPicks, productMap, products]
  );
  const detailed = useMemo(
    () =>
      cart
        .map((i) => ({ ...i, product: productMap.get(i.productId) }))
        .filter((i): i is CartItem & { product: Product } => !!i.product),
    [cart, productMap]
  );
  const count = detailed.reduce((n, i) => n + i.quantity, 0);
  // Mix-and-match bundles made only of public-shop products (empty unless switched on).
  const [bundles, setBundles] = useState<Bundle[]>([]);
  useEffect(() => {
    fetch("/api/bundles", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : { bundles: [] }))
      .then((d) => setBundles(d.bundles || []))
      .catch(() => {});
  }, []);
  const priced = useMemo(() => priceCart(detailed, bundles, null), [detailed, bundles]);
  const bundleHint = useMemo(() => nextBundleHint(detailed, bundles, new Map(products.map((p) => [p.id, p.name]))), [detailed, bundles, products]);
  // Mirrors /api/retail/checkout exactly: unit price after any sale price or
  // percent promo, then quantity promos (BOGO) come off as a discount.
  const subtotal = detailed.reduce((n, i) => n + parsePrice(effectivePrice(i.product)) * i.quantity, 0);
  const cartDiscount = priced.discount;
  const payable = Math.max(0, subtotal - cartDiscount);

  return (
    <>
      <div className={embedded ? "shell shell-embedded" : "shell"}>
        {!embedded && (
        <header className="masthead">
          <a className="masthead-brand" href="/" aria-label={`${brand.name} home`}>
            <div className="logo-mark floaty" aria-hidden="true">
              <span></span><span></span><span></span><span></span>
            </div>
            <h1 className="masthead-title">{brand.name}</h1>
          </a>
          <SiteNav current={intro ? undefined : "shop"} stores={stores} concierge>
            <button className="cart-button" onClick={() => setCartOpen(true)}>
              <NavIcon name="basket" /> Cart{count > 0 && <span className="cart-count">{count}</span>}
            </button>
          </SiteNav>
        </header>
        )}

        {!embedded && intro}
        {!embedded && !intro && (
        <div className="retail-intro">
          <h2>{brand.name}</h2>
          <p>{brand.tagline}</p>
          <a className="retail-about-link" href="/about">Read about us&nbsp;→</a>
        </div>
        )}

        {tiles.length === 0 ? (
          <div className="empty">Our shop is being restocked. Please check back soon.</div>
        ) : (
          <>
          <div className="shop-controls shop-controls-solo">
            <button
              type="button"
              className="grid-toggle"
              onClick={toggleOneUp}
              aria-pressed={oneUp}
              title={oneUp ? "Show two per row" : "Show one per row"}
            >
              <span aria-hidden="true">{oneUp ? "▤" : "▦"}</span>
              <span className="sr-only">
                {oneUp ? "Switch to two per row" : "Switch to one per row"}
              </span>
            </button>
          </div>
          <div className={`grid${oneUp ? " grid-one-up" : ""}`}>
            {/* Gift card box first in the shop. */}
            {giftTile && !featuredIds && (
              <article
                className="card card-gift fade-rise"
                style={{ animationDelay: "0ms" }}
                onClick={() => { window.location.href = "/gift-cards"; }}
              >
                <div className="card-image card-gift-art" aria-hidden="true">
                  <div className="card-gift-back"><GiftCardArt occasion="holidays" amount={100} size="small" tilt={false} /></div>
                  <div className="card-gift-front"><GiftCardArt occasion="just-because" amount={50} size="small" tilt={false} /></div>
                </div>
                <div className="card-meta">
                  <div>
                    <div className="card-name">Gift card</div>
                    <div className="card-category">Gift cards</div>
                  </div>
                  <div className="card-price"><span className="price-now">From {giftMoney(GIFT_MIN)}</span></div>
                </div>
                <a className="card-add" href="/gift-cards" onClick={(e) => e.stopPropagation()}>
                  Send a gift card
                </a>
              </article>
            )}
            {tiles.map(({ key, member, product: p }, idx) =>
              member ? (
                <MemberPickCard key={key} product={p} pickedBy={pickedBy} next={signInNext} delay={Math.min(idx * 60, 480)} />
              ) : p && (
              <article key={p.id} className="card fade-rise" style={{ animationDelay: `${Math.min(idx * 60, 480)}ms` }}>
                <div className="card-image" onClick={() => setSelected(p)}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={p.image} alt={p.name} loading="lazy" />
                  <ProductFlags product={p} />
                  {pickedBy && <span className="card-pick">♥ {pickedBy}&rsquo;s pick</span>}
                  {p.video && <span className="card-video-chip">▶ Video</span>}
                </div>
                <div className="card-meta" onClick={() => setSelected(p)}>
                  <div>
                    <div className="card-name">{p.name}</div>
                    {p.category && <div className="card-category">{p.category}</div>}
                  </div>
                  <PriceTag product={p} />
                </div>
                <button className="card-add" onClick={(e) => { e.stopPropagation(); addToCart(p.id); }}>
                  Add to cart
                </button>
              </article>
              )
            )}
          </div>
          </>
        )}

        {!embedded && outro}

        {!embedded && (
        <footer className="footnotes">
          <div className="footnotes-ornament" aria-hidden="true">
            <span></span><span>{brand.emoji}</span><span></span>
          </div>
          <div className="footnotes-grid">
            <div className="footnote">
              <div className="footnote-icon" aria-hidden="true">📦</div>
              <div className="footnote-title">Shipping</div>
              <p>{brand.shippingNote} Questions? Email{" "}
                <a href={`mailto:${brand.supportEmail}`}>{brand.supportEmail}</a>.
              </p>
            </div>
            <div className="footnote">
              <div className="footnote-icon" aria-hidden="true">🌿</div>
              <div className="footnote-title">Join {brand.members}</div>
              <p>
                Our members enjoy a private catalog, member pricing, and early access to events.{" "}
                <a href="/">Request access&nbsp;→</a>
              </p>
            </div>
          </div>
        </footer>
        )}
      </div>

      {/* A running basket total that follows the shopper down the page.
          Embedded mode has no header at all; on /retail the masthead cart
          scrolls out of sight, so it earns its place on both. */}
      {count > 0 && !cartOpen && !checkoutOpen && (
        <button className="cart-fab" onClick={() => setCartOpen(true)}>
          🧺 {count} · ${payable.toFixed(2)}
        </button>
      )}

      {selected && (
        <BodyPortal>
        <div className="modal-backdrop" onClick={() => setSelected(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()} style={{ overflowX: "hidden" }}>
            <button className="modal-close" onClick={() => setSelected(null)} aria-label="Close">×</button>
            <div className="modal-image">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={selected.image} alt={selected.name} />
            </div>
            <div className="modal-body">
              <ProductVideo url={selected.video} title={selected.name} />
              <h2 className="modal-name">{selected.name}</h2>
              {selected.category && <div className="card-category" style={{ marginTop: "0.5rem" }}>{selected.category}</div>}
              <div className="modal-price">
                {onSale(selected) && <span className="price-was">{selected.price}</span>}
                {effectivePrice(selected)}
                {promoLabel(selected) && (
                  <span className="promo-note">{promoLabel(selected)}</span>
                )}
              </div>
              <FormattedDescription text={selected.description} />
              <RestockNote product={selected} />
              <button className="submit" onClick={() => { addToCart(selected.id); setSelected(null); }}>
                Add to cart
              </button>
              {cardPay && <BuyNowCard items={[{ productId: selected.id, quantity: 1 }]} from="card" className="buy-alt modal-buy" />}
              <AskAboutProduct product={selected} onAsk={() => setSelected(null)} />
              <StoreHint productId={selected.id} />
            </div>
          </div>
        </div>
        </BodyPortal>
      )}

      {cartOpen && (
        <BodyPortal>
        <div className="drawer-backdrop" onClick={() => setCartOpen(false)}>
          <aside className="cart-drawer" onClick={(e) => e.stopPropagation()}>
            <div className="cart-drawer-head">
              <h2>Your basket</h2>
              <button className="history-close" style={{ position: "static" }} onClick={() => setCartOpen(false)}>×</button>
            </div>
            {detailed.length === 0 ? (
              <div className="empty" style={{ padding: "3rem 1rem" }}>Your basket is empty.</div>
            ) : (
              <>
                <div className="cart-items">
                  {detailed.map(({ product, quantity }) => (
                    <div key={product.id} className="cart-item">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={product.image} alt={product.name} />
                      <div className="cart-item-info">
                        <div className="cart-item-name">{product.name}</div>
                        <div className="cart-item-price">{effectivePrice(product)}</div>
                        <RestockNote product={product} compact />
                        <div className="cart-item-qty">
                          <button onClick={() => setQty(product.id, quantity - 1)}>−</button>
                          <span>{quantity}</span>
                          <button onClick={() => setQty(product.id, quantity + 1)}>+</button>
                        </div>
                      </div>
                      <div className="cart-item-total">
                        ${(parsePrice(effectivePrice(product)) * quantity).toFixed(2)}
                      </div>
                    </div>
                  ))}
                </div>
                <div className="cart-drawer-foot">
                  <div className="cart-subtotal">
                    <span>Subtotal</span><strong>${subtotal.toFixed(2)}</strong>
                  </div>
                  {priced.bundles.map((b) => (
                    <div key={b.id} className="cart-subtotal cart-savings">
                      <span>{b.name} bundle{b.sets > 1 ? ` ×${b.sets}` : ""}{b.capped ? CAP_NOTE : ""}</span><strong>−${b.savings.toFixed(2)}</strong>
                    </div>
                  ))}
                  {priced.promoSavings > 0 && (
                    <div className="cart-subtotal cart-savings">
                      <span>Promo savings{priced.promoCapped ? CAP_NOTE : ""}</span><strong>−${priced.promoSavings.toFixed(2)}</strong>
                    </div>
                  )}
                  {bundleHint && <div className="cart-bundle-hint">🌿 {bundleHint}</div>}
                  <div style={{ fontSize: "0.8rem", color: "var(--ink-soft)", marginBottom: "0.9rem" }}>
                    {pickup ? "+ $10 shipping, or free local pickup" : "+ $10 shipping"}
                  </div>
                  {cardPay && (
                    <>
                      <BuyNowCard items={detailed.map((i) => ({ productId: i.productId, quantity: i.quantity }))} from="cart" className="buy-alt cart-buy" label="Pay now" total={payable} />
                      <div className="pay-or">or</div>
                    </>
                  )}
                  <button className="submit" onClick={() => { setCartOpen(false); setCheckoutOpen(true); }}>
                    {pickup ? "Checkout · Venmo, Zelle or cash" : "Checkout · Venmo or Zelle"}
                  </button>
                </div>
              </>
            )}
          </aside>
        </div>
        </BodyPortal>
      )}

      {checkoutOpen && (
        <BodyPortal>
        <RetailCheckout
          items={detailed}
          bundles={bundles}
          pickup={pickup}
          onClose={() => setCheckoutOpen(false)}
          onComplete={() => persist([])}
        />
        </BodyPortal>
      )}
    </>
  );
}

function RetailCheckout({
  items: cartItems,
  bundles,
  pickup = false,
  onClose,
  onComplete,
}: {
  items: Array<CartItem & { product: Product }>;
  bundles: Bundle[];
  /** cash_pickup switch: offer Local pickup, paid by invoice or cash at pickup. */
  pickup?: boolean;
  onClose: () => void;
  onComplete: () => void;
}) {
  const [shippingMethod, setShippingMethod] = useState<"ship" | "pickup">("ship");
  const [paymentMethod, setPaymentMethod] = useState<"invoice" | "cash">("invoice");
  const isPickup = pickup && shippingMethod === "pickup";
  // Cash-pickup-only sales apply to Local pickup + cash (the server prices the same way).
  const cash = isPickup && paymentMethod === "cash";
  const items = useMemo(() => (cash ? cartItems.map((i) => ({ ...i, product: asCash(i.product) })) : cartItems), [cartItems, cash]);
  const base = useMemo(() => priceCart(items, bundles, null), [items, bundles]);
  const subtotal = items.reduce((n, i) => n + parsePrice(effectivePrice(i.product)) * i.quantity, 0);
  const cashSaves = useMemo(() => {
    if (!pickup || cash || !cartItems.some((i) => i.product.cashOnly)) return 0;
    const now = priceCart(cartItems, bundles, null);
    const c = priceCart(cartItems.map((i) => ({ ...i, product: asCash(i.product) })), bundles, null);
    return Math.round((now.subtotal - now.discount - (c.subtotal - c.discount)) * 100) / 100;
  }, [pickup, cash, cartItems, bundles]);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [addressLine1, setAddressLine1] = useState("");
  const [addressLine2, setAddressLine2] = useState("");
  const [city, setCity] = useState("");
  const [state, setState] = useState("");
  const [postalCode, setPostalCode] = useState("");
  const [note, setNote] = useState("");
  const [subscribe, setSubscribe] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [placed, setPlaced] = useState(false);
  /** Cash at pickup: the amount to bring. */
  const [placedCash, setPlacedCash] = useState<number | null>(null);
  const [invoiceEmailed, setInvoiceEmailed] = useState(true);
  /** Pay by card / Apple Pay right away (lib/cardPay.ts). */
  const [cardToken, setCardToken] = useState("");
  const [cardTotal, setCardTotal] = useState(0);
  const [error, setError] = useState("");

  // Discount code. Arriving through an ambassador's page fills in their code.
  const [codeInput, setCodeInput] = useState("");
  const [codeChecking, setCodeChecking] = useState(false);
  const [codeError, setCodeError] = useState("");
  // The code's rules; the cart works out what it saves (one best discount per item, lib/bundles.ts).
  const [applied, setApplied] = useState<null | { code: string; type: "percentage" | "fixed"; value: number; fromAmbassador?: boolean }>(null);
  async function applyCode(raw = codeInput, fromAmbassador = false) {
    const code = raw.trim();
    if (!code) return;
    setCodeChecking(true);
    setCodeError("");
    try {
      const res = await fetch("/api/retail/discount", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code, subtotal: Math.max(0, base.subtotal - base.discount) }),
      });
      const data = await res.json().catch(() => ({}));
      if (data.ok) setApplied({ code: data.code, type: data.type === "fixed" ? "fixed" : "percentage", value: Number(data.value) || 0, fromAmbassador });
      else {
        setApplied(null);
        // An ambassador's code that no longer works stays quiet; one they typed says why.
        if (!fromAmbassador) setCodeError(data.error || "That code isn't valid.");
      }
    } catch {
      if (!fromAmbassador) setCodeError("Could not check that code. Try again.");
    }
    setCodeChecking(false);
  }
  useEffect(() => {
    const code = ambassadorRef()?.code;
    if (code) {
      setCodeInput(code);
      applyCode(code, true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // One best discount per item, the same as /api/retail/checkout: the code only
  // counts where it beats the item's own sale, BOGO or bundle.
  const pricedCart = useMemo(
    () => (applied ? priceCart(items, bundles, null, undefined, { type: applied.type, value: applied.value }) : base),
    [base, applied, items, bundles]
  );
  const discount = pricedCart.discount;
  const bundleLines: AppliedBundle[] = pricedCart.bundles;
  const codeSavings = pricedCart.codeSavings;

  const shippingCost = isPickup ? 0 : SHIPPING_FLAT;
  const total = Math.max(0, subtotal - discount - codeSavings) + shippingCost;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError("");
    try {
      const res = await fetch("/api/retail/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          items: items.map((i) => ({ productId: i.productId, quantity: i.quantity })),
          name, email, phone, note, subscribe,
          address: isPickup ? undefined : { addressLine1, addressLine2, city, state, postalCode },
          shippingMethod: isPickup ? "pickup" : "ship",
          paymentMethod: cash ? "cash" : "invoice",
          ambassador: ambassadorRef(),
          discountCode: applied?.code,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || "Something went wrong. Please try again.");
        setSubmitting(false);
        return;
      }
      track("order_placed", { value: total, shop: "public", campaign: sessionCampaign() });
      onComplete();
      setInvoiceEmailed(data.emailed !== false);
      setPlacedCash(cash ? total : null);
      setCardToken(typeof data.cardToken === "string" ? data.cardToken : "");
      setCardTotal(Number(data.cardTotal) || total);
      setPlaced(true);
    } catch {
      setError("Network error. Please try again.");
    }
    setSubmitting(false);
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal checkout-modal" onClick={(e) => e.stopPropagation()}>
        <button className="modal-close" onClick={onClose} aria-label="Close">×</button>
        <div className="modal-body" style={{ width: "100%" }}>
          {placed ? (
            <div className="success fade-rise" style={{ textAlign: "center" }}>
              Thank you — your order has been placed! 🌿
              <div style={{ fontSize: "0.9rem", marginTop: "1rem", fontStyle: "normal", color: "var(--ink-soft)" }}>
                {placedCash !== null ? (
                  <>
                    No payment needed now — just bring ${placedCash.toFixed(2)} in cash when you pick up at {PICKUP_ADDRESS}.
                    {invoiceEmailed
                      ? " A confirmation with pickup details is on its way to your inbox, with a button to tap once you've collected it."
                      : " We couldn't email your confirmation just now — our team has been told and will send the pickup details shortly."}
                  </>
                ) : cardToken ? (
                  <>
                    Pay now by card, Apple Pay or Google Pay below.{" "}
                    {invoiceEmailed
                      ? "Or use the invoice on its way to your inbox to pay with Venmo or Zelle."
                      : "Or pay with Venmo or Zelle from the invoice we'll email you shortly."}
                  </>
                ) : invoiceEmailed ? (
                  <>
                    An invoice with payment instructions is on its way to your inbox.
                    Once you've paid, use the link in the email to let us know.
                  </>
                ) : (
                  <>
                    We couldn't email your invoice just now — our team has been told and will send it to you shortly.
                    Your order is saved, so there's no need to order again.
                  </>
                )}
              </div>
              {cardToken && (
                <div className="checkout-card-pay">
                  <CardPayButton token={cardToken} total={cardTotal} />
                </div>
              )}
              <button className="submit" style={{ marginTop: "1.5rem" }} onClick={onClose}>
                Back to the shop
              </button>
            </div>
          ) : (
            <>
              <h2 className="modal-name" style={{ fontSize: "1.7rem" }}>Checkout</h2>
              <div className="checkout-summary">
                {items.map(({ product, quantity }) => (
                  <div key={product.id} className="pay-item">
                    <span>{product.name} ×&nbsp;{quantity}</span>
                    <span>${(parsePrice(effectivePrice(product)) * quantity).toFixed(2)}</span>
                  </div>
                ))}
                {bundleLines.map((b) => (
                  <div key={b.id} className="pay-item pay-savings">
                    <span>{b.name} bundle{b.sets > 1 ? ` ×${b.sets}` : ""}{b.capped ? CAP_NOTE : ""}</span><span>−${b.savings.toFixed(2)}</span>
                  </div>
                ))}
                {discount - bundleLines.reduce((n, b) => n + b.savings, 0) > 0.004 && (
                  <div className="pay-item pay-savings">
                    <span>Promo savings{pricedCart.promoCapped ? CAP_NOTE : ""}</span><span>−${(discount - bundleLines.reduce((n, b) => n + b.savings, 0)).toFixed(2)}</span>
                  </div>
                )}
                {codeSavings > 0 && applied && (
                  <div className="pay-item pay-savings">
                    <span>Code {applied.code}{pricedCart.codeCapped ? CAP_NOTE : ""}</span><span>−${codeSavings.toFixed(2)}</span>
                  </div>
                )}
                <div className="pay-item"><span>{isPickup ? "Local pickup" : "Shipping"}</span><span>{isPickup ? "Free" : `$${SHIPPING_FLAT.toFixed(2)}`}</span></div>
                <div className="pay-item pay-total"><span>Total</span><span>${total.toFixed(2)}</span></div>
              </div>

              <div className="field" style={{ marginBottom: "1.1rem" }}>
                <label>Discount code (optional)</label>
                {applied ? (
                  <div className="code-applied">
                    {codeSavings > 0 ? (
                      <span>✓ <strong>{applied.code}</strong> applied, saving ${codeSavings.toFixed(2)}{pricedCart.codeCapped ? CAP_NOTE : ""}</span>
                    ) : (
                      <span><strong>{applied.code}</strong> isn&apos;t needed: your cart&apos;s own deals already save you more. Discounts don&apos;t combine, so you always get the best one.</span>
                    )}
                    <button type="button" onClick={() => { setApplied(null); setCodeInput(""); }}>Remove</button>
                  </div>
                ) : (
                  <>
                    <div className="code-row">
                      <input
                        type="text"
                        value={codeInput}
                        onChange={(e) => setCodeInput(e.target.value.toUpperCase())}
                        placeholder="Enter code"
                        aria-label="Discount code"
                        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); applyCode(); } }}
                      />
                      <button type="button" onClick={() => applyCode()} disabled={codeChecking || !codeInput.trim()}>
                        {codeChecking ? "Checking…" : "Apply"}
                      </button>
                    </div>
                    {codeError && <div className="code-error">{codeError}</div>}
                  </>
                )}
              </div>

              <form onSubmit={submit} style={{ display: "flex", flexDirection: "column", gap: "1.1rem" }}>
                <div className="field">
                  <label>Name</label>
                  <input required value={name} onChange={(e) => setName(e.target.value)} />
                </div>
                <div className="field">
                  <label>Email</label>
                  <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
                </div>
                <div className="field">
                  <label>Phone (optional)</label>
                  <input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
                </div>
                {pickup && (
                  <div className="field">
                    <label>Delivery</label>
                    <div className="choice-row">
                      <label className={`choice ${shippingMethod === "ship" ? "active" : ""}`}>
                        <input type="radio" name="method" checked={shippingMethod === "ship"} onChange={() => setShippingMethod("ship")} />
                        <span>📦 Ship to me<small>$10 flat</small></span>
                      </label>
                      <label className={`choice ${shippingMethod === "pickup" ? "active" : ""}`}>
                        <input type="radio" name="method" checked={shippingMethod === "pickup"} onChange={() => setShippingMethod("pickup")} />
                        <span>🌄 Local pickup<small>Free{brand.city ? ` · ${brand.city}` : ""}</small></span>
                      </label>
                    </div>
                    {cashSaves > 0 && <p className="cash-hint">💵 Choose Local pickup and Cash at pickup to save ${cashSaves.toFixed(2)} with cash pickup deals.</p>}
                  </div>
                )}
                {isPickup && (
                  <div className="field">
                    <label>How would you like to pay?</label>
                    <div className="choice-row">
                      <label className={`choice ${paymentMethod === "invoice" ? "active" : ""}`}>
                        <input type="radio" name="paymethod" checked={paymentMethod === "invoice"} onChange={() => setPaymentMethod("invoice")} />
                        <span>✉️ Pay by invoice<small>Venmo or Zelle, emailed to you</small></span>
                      </label>
                      <label className={`choice ${paymentMethod === "cash" ? "active" : ""}`}>
                        <input type="radio" name="paymethod" checked={paymentMethod === "cash"} onChange={() => setPaymentMethod("cash")} />
                        <span>💵 Cash at pickup<small>Bring ${total.toFixed(2)}</small></span>
                      </label>
                    </div>
                  </div>
                )}
                {isPickup && (
                  <div className="pickup-box">
                    <div className="pickup-title">Pickup location</div>
                    <div className="pickup-addr">{PICKUP_ADDRESS}</div>
                    <p>{PICKUP_WHERE} Full instructions are included in your confirmation email.</p>
                  </div>
                )}
                {!isPickup && (
                  <div className="field">
                    <label>Shipping address</label>
                    <input required placeholder="Street address" value={addressLine1} onChange={(e) => setAddressLine1(e.target.value)} />
                    <input placeholder="Apt, suite (optional)" value={addressLine2} onChange={(e) => setAddressLine2(e.target.value)} style={{ marginTop: "0.5rem" }} />
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(100px, 1fr))", gap: "0.5rem", marginTop: "0.5rem" }}>
                      <input required placeholder="City" value={city} onChange={(e) => setCity(e.target.value)} />
                      <input required placeholder="State" value={state} onChange={(e) => setState(e.target.value)} />
                      <input required placeholder="ZIP" value={postalCode} onChange={(e) => setPostalCode(e.target.value)} />
                    </div>
                  </div>
                )}
                <div className="field">
                  <label>Note (optional)</label>
                  <textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
                </div>
                <label className="inquiry-check">
                  <input type="checkbox" checked={subscribe} onChange={(e) => setSubscribe(e.target.checked)} />
                  <span>
                    <strong>Email me about new products and events</strong>
                    <small>Unsubscribe any time.</small>
                  </span>
                </label>
                <button type="submit" className="submit" disabled={submitting}>
                  {submitting ? "Placing…" : `Place order · $${total.toFixed(2)}`}
                </button>
                {error && <div className="gate-error">{error}</div>}
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * A members-only pick on an ambassador's page. Signed-in members get the real product,
 * opening in the members' shop. Everyone else gets a frosted placeholder with no product
 * details at all (none were sent), a way to sign in and come back here, and a way to join.
 */
function MemberPickCard({ product, pickedBy, next, delay }: { product: Product | null; pickedBy?: string; next?: string; delay: number }) {
  const style = { animationDelay: `${delay}ms` };
  if (product) {
    const href = `/gallery?product=${encodeURIComponent(product.id)}`;
    return (
      <article className="card card-members fade-rise" style={style}>
        <a className="card-image" href={href}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={product.image} alt={product.name} loading="lazy" />
          <ProductFlags product={product} />
          <span className="card-members-tag">Members only</span>
          {pickedBy && <span className="card-pick">♥ {pickedBy}&rsquo;s pick</span>}
        </a>
        <a className="card-meta" href={href}>
          <div>
            <div className="card-name">{product.name}</div>
            {product.category && <div className="card-category">{product.category}</div>}
          </div>
          <PriceTag product={product} />
        </a>
        <a className="card-add card-add-link" href={href}>View in members&rsquo; shop</a>
      </article>
    );
  }
  const signIn = `/?next=${encodeURIComponent(next || "/")}#top`;
  return (
    <article className="card card-locked fade-rise" style={style} aria-label="Members-only pick">
      <div className="card-image card-locked-art" aria-hidden="true">
        <span className="card-locked-blob card-locked-blob-1" />
        <span className="card-locked-blob card-locked-blob-2" />
        <span className="card-locked-blob card-locked-blob-3" />
        <span className="card-locked-lock">
          <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <rect x="5" y="10.5" width="14" height="10" rx="2.2" />
            <path d="M8.5 10.5V7.5a3.5 3.5 0 0 1 7 0v3" />
          </svg>
        </span>
        <span className="card-members-tag">Members only</span>
        {pickedBy && <span className="card-pick">♥ {pickedBy}&rsquo;s pick</span>}
      </div>
      <div className="card-meta card-locked-meta">
        <div>
          <div className="card-name">A members-only favorite</div>
          <div className="card-category">Sign in to see what {pickedBy || "they"} picked</div>
        </div>
      </div>
      <a className="card-add card-add-link" href={signIn}>Sign in to see</a>
      <a className="card-locked-join" href="/#join">Not a member? Request membership&nbsp;→</a>
    </article>
  );
}
