/**
 * BRAND CONFIGURATION — the one file to edit for a new client.
 *
 * Everything customer-facing (site names, emails, copy, payment handles,
 * time zone, decorative theme) reads from here. Any value can also be
 * overridden with an environment variable at build time (see lib/brand.ts),
 * so one codebase can serve several deployments.
 *
 * After changing this file: `npm run build` (and `npm run sync:course` if you
 * also edited the staff guide HTML).
 */
const brandConfig = {
  /** Public business name, e.g. "Northwind Goods". */
  name: "Morea Tea Company",
  /** Short form used in "the Northwind team", "Northwind Concierge". */
  shortName: "Morea",
  /** Name of the members-only area, e.g. "The Inner Circle". */
  members: "The Morea Tea Club",
  /** Legal / trading name shown in the footer and Terms. */
  legalName: "Morea Tea Company",

  /** Canonical public URL, no trailing slash. NEXT_PUBLIC_SITE_URL overrides it. */
  siteUrl: "https://moreateaco.com",
  /** Hostnames that count as "our site" for links in campaigns and notes. */
  domains: ["moreateaco.com", "www.moreateaco.com"],
  /** Where customer questions go (Reply-To on every customer email, shown on the site). */
  supportEmail: "moreateacompany@gmail.com",

  /** Hero line under the shop title. */
  tagline: "The art of herbal tea. Organic loose leaf blends, each with an original painting by Morea.",
  /** One sentence used in page metadata and the Concierge's briefing. */
  description: "an artist-run organic loose leaf tea company in Chico, California, with original paintings on every tin",
  /** What the shop sells, in a few words, for emails and the Concierge. */
  productsPhrase: "organic loose leaf teas",
  /** Where the business is based (footer: "Site made with ♥ in …"). Empty = line hidden. */
  city: "Chico, California",
  /** Minimum age to join the members area. 0 = no age gate copy. */
  minimumAge: 0,

  /** Emoji used as the brand mark in empty states, emails and section breaks. */
  emoji: "🍵",
  /** "meadow" keeps the illustrated valley and entrance animation; "plain" hides them. */
  decor: "plain" as "meadow" | "plain",

  /** Optional link to an external consultation/booking form (members' gallery footer). Empty = hidden. */
  consultationFormUrl: "",
  /**
   * Free phone consultations (/consultation, switch consultation_form): the
   * statement people agree to (and sign by typing their name) before asking
   * for a call. Empty = a general default (lib/consultSlots.ts).
   */
  consultationAcknowledgement: "",

  /** Legal pages (/terms, /privacy): whose law applies and where disputes go. county "" = just the state's courts. */
  legal: { state: "California", county: "" },

  /** Local pickup. Shown at checkout, on the order confirmation and in the order email. */
  pickup: {
    address: "Chico, California (exact spot sent with your order)",
    where: "Pick up at the Morea Tea booth at the Chico Saturday Farmers Market, or at a time we arrange by email.",
    notes: [
      "Market pickups are on Saturday mornings.",
      "If you have any trouble locating your order, just reach out and we'll help right away.",
    ],
  },

  /** Invoice payment instructions. Leave a handle empty to hide that option. */
  payments: {
    venmoHandle: "",
    zelle: "",
    /**
     * Zelle payment matching (Orders → Venmo / Zelle payments): the bank that
     * emails you "You received money with Zelle". Its emails are trusted only
     * when signed by this domain (or a subdomain, e.g. notify.wellsfargo.com).
     * Reading is tuned to Wells Fargo's layout; other banks' emails are read as a
     * best guess that staff check. Env: ZELLE_BANK_NAME / ZELLE_BANK_DOMAIN.
     */
    zelleBank: { name: "Wells Fargo", domain: "wellsfargo.com" },
  },

  /** IANA time zone the business runs on (reports, "today", cron windows). */
  timezone: "America/Los_Angeles",
  /** Human label for the time zone, used in copy like "8am–5pm Pacific time". */
  timezoneLabel: "Pacific",
  /** Business hours copy for the Concierge. */
  businessHours: "Replies within a day, Mon–Sat",

  /**
   * Events popup for locals (switch local_events_note, Settings → Events popup):
   * members who sign in within `miles` of this town get one small note about the
   * next upcoming event. This is only the starting value; staff change the town
   * and miles in Settings. lat/lon = the town's position on the map; `found` = the
   * full place name shown in the panel.
   */
  eventsArea: { place: "Chico, CA", lat: 39.7285, lon: -121.8375, miles: 60, found: "Chico, Butte County, California, United States" },

  /** Flat shipping copy ("Flat $10 shipping per order"). Keep in sync with lib/pricing.ts. */
  shippingNote: "Flat $10 shipping per order.",
} as const;

export default brandConfig;
