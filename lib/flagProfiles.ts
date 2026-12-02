import type { Env, FlagKey } from "./flags";

/**
 * Switch profiles: per-deployment starting values for the feature switches.
 *
 * Set FLAG_PROFILE (server env, e.g. "morea") and every switch that has never
 * been set in Settings → Feature switches starts at the profile's value
 * instead of the default in lib/flags.ts. Anything staff switch in Settings
 * still wins, so a lean client can grow into a feature with one tap and no
 * redeploy. Switches a profile doesn't name keep their usual default.
 * No FLAG_PROFILE (or an unknown name) = the usual defaults everywhere.
 */
export type FlagProfile = {
  label: string;
  /** Same value in every environment (stage and live start alike). */
  values: Partial<Record<FlagKey, boolean>>;
};

export const FLAG_PROFILES: Record<string, FlagProfile> = {
  // Morea Tea Company: a one-person tea and art shop. Public shop first, card
  // checkout, email list, events and local pickup at markets. Everything else
  // starts off and can be switched on as the business grows (see
  // clients/morea/README.md for the reasoning per switch).
  morea: {
    label: "Morea Tea Company (lean)",
    values: {
      // On: what she needs at launch
      campaigns: true,
      analytics_v2: true,
      scheduled_sales: true,
      faq_page: true,
      card_payments: true,
      cash_pickup: true,
      pickup_ready: true,
      stock_counts: true,
      local_events_note: true,
      email_code_login: true,
      member_passkeys: true,
      admin_passkeys: true,
      admin_magic_link: true,
      rotating_staff_password: true,
      suspicious_activity: true,
      site_requests: true,
      // Off for now: ready to switch on later
      ai_assistant: false,
      ai_admin_actions: false,
      ai_product_copy: false,
      concierge_learning: false,
      voice_concierge: false,
      concierge_photos: false,
      manager_review: false,
      gift_cards: false,
      gift_card_designer: false,
      account_credit: false,
      bundles_specific_products: false,
      invoice_reminders: false,
      venmo_matching: false,
      product_videos: false,
      store_locator: false,
      retail_portal: false,
      ambassador_pages: false,
      ambassador_panel: false,
      ambassador_welcome: false,
      consultation_form: false,
      login_map: false,
      seasonal_entrance: false,
      seasonal_site: false,
      night_sky: false,
    },
  },
};

/** The active profile's name, or "" for none. Read per call so tests can change it. */
export function activeProfileName(): string {
  const n = (process.env.FLAG_PROFILE || "").trim().toLowerCase();
  return n && Object.prototype.hasOwnProperty.call(FLAG_PROFILES, n) ? n : "";
}

/** Starting value for a switch: the active profile's if it names it, else the built-in default. */
export function startingValue(key: FlagKey, env: Env, builtIn: Record<Env, boolean>): boolean {
  const name = activeProfileName();
  const v = name ? FLAG_PROFILES[name].values[key] : undefined;
  return typeof v === "boolean" ? v : builtIn[env];
}
