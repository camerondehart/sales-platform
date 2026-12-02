# Morea Tea Company deployment

Morea is an artist in Chico, California who sells organic loose leaf teas with
her own paintings on the labels. This folder holds everything that makes the
platform hers. The platform code is shared with every other client.

Design preview of the storefront (galleries, placards, tea club waitlist):
https://claude.ai/artifact/4y8xS3fAjQxVGjg28zFi2d

## Deploying

Hosted on Vercel the same way as the 4Peaks site: Vercel Blob for data, Resend for email, the Vercel AI Gateway for the Concierge, and the crons in `vercel.json`.

| Setting | Value |
| --- | --- |
| Build command | `node scripts/use-client.mjs morea && next build` |
| `FLAG_PROFILE` | `morea` (starting values for the feature switches, `lib/flagProfiles.ts`) |
| `NEXT_PUBLIC_SITE_URL` | `https://moreateaco.com` |
| `AUTH_SECRET`, `ADMIN_PASSWORD` | Required, as for every deployment |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | Card, Apple Pay and Google Pay (only if checkout runs on this platform, see below) |
| `RESEND_API_KEY`, `INQUIRY_FROM_EMAIL`, `INQUIRY_TO_EMAIL` | Email list, receipts and staff alerts |
| `BLOB_READ_WRITE_TOKEN` | Live data (Vercel Blob) |
| `AI_GATEWAY_API_KEY` | Vercel AI Gateway. Set it at launch; the Concierge switches start off, so nothing is spent until one is switched on |
| `CRON_SECRET` | Protects the cron endpoints |

`use-client.mjs` copies `brand.config.ts` and the starting catalog
(`products.json`) into place. Live products are in Blob and are never touched
by it; pass `--keep-products` to leave `data/products.json` alone.

## The tea gallery

The plan presents the teas like an art show: each tea hangs beside the painting
on its label, with a placard, grouped into rooms.

- **Room** = product `category` (`Calm`, `Energy`, `Seasons & cycles`). Shop
  categories already group the shop, so the rooms work today.
- **Placard** = product `description`, in the platform's house format: lede,
  the painting's name, an Ingredients list, "May help", "How to use" (brewing)
  and "Size".
- **Painting** = product `image`. `public/morea/*.jpg` are Morea's own product
  photos from her Etsy shop. Deep Black isn't on Etsy, so it has a drawn
  stand-in (`deep-black.svg`) until she photographs it.

The starting catalog has her 11 current teas from Etsy and her Wix site, with
real names and Etsy prices. Ingredient lists are sample copy for Morea to
correct. Deep Black, Rose Sunset Green, Immuni-Tea and Peach Berry Rooibos have
no price on Etsy, so they start at $16 to match her other pouches.

## Feature switches (profile `morea`)

Everything starts off unless it is something she needs at launch. Each one can
be switched on in Settings → Feature switches with no redeploy.

| On at launch | Why |
| --- | --- |
| Card & Apple Pay checkout | The plan promises Apple Pay, Google Pay and cards |
| Cash pickup and Ready-for-pickup | Local pickup at Chico markets |
| Stock counts | Small batches run out |
| Email template library, Scheduled sitewide sales | Monthly email and repeat-customer offers |
| FAQ page | Holistic health questions, answered in her words |
| Visitor analytics | Feeds the activity reports in the care plan |
| Events note for locals | "Where to find you next" for festival fans |
| Email code, Face ID sign-in, staff sign-in link, daily staff password | Easy, safe sign-in for a one-person shop |
| Suspicious activity flags | Flags only, never blocks |
| Site change requests | Her small change requests reach Cam (needs the GitHub variables) |

| Off for now | Switch on when |
| --- | --- |
| Concierge (all AI switches) | She wants chat help or product copy help (adds AI cost) |
| Gift cards, custom designs, account credit | Holiday gifting |
| Mix-and-match bundles | Sampler sets |
| Venmo / Zelle matching, invoice reminders | She takes payments by invoice |
| Ambassador pages and panel | She works with creators or affiliates (Phase 2 social) |
| Retail store portal, store locator | Shops start stocking her teas |
| Phone consultations | Not part of her business |
| Seasonal entrance, seasonal site, night sky | Only with the meadow look; Morea uses `decor: "plain"` |
| Sign-in map, product videos | Nice to have later |

"Safe storage for products & discount codes" is shared storage, so the profile
leaves it at its default. Switch it on after the first good deploy.

## Open decisions for Cam

1. **Checkout: Stripe here, or Square.** The profile assumes the platform's
   Stripe checkout. If Morea stays on Square, switch Card & Apple Pay off and a
   Square adapter is new work.
2. **Shipping.** The platform charges a flat $10 (`SHIPPING_FLAT` in both
   checkouts and both shop screens). Etsy shows free shipping on her teas, so
   she may want free or a different rate. That is a pricing change, so it is
   left as is until Cam decides.
3. **Tea club subscriptions.** The platform has a members area (named "The
   Morea Tea Club"), an email list and members-only products, but no recurring
   billing. Monthly or seasonal boxes that charge automatically would be a new
   switched feature (Stripe subscriptions).
4. **Storefront look.** This branch sets her brand, switches and catalog. The
   gallery storefront design (framed paintings, placards, rooms) is the next
   piece of work on the public shop pages.
