import { isEnabled } from "@/lib/flags";
import { getSettings } from "@/lib/settings";

/**
 * Products tab checkbox "Show gift cards in the shop as a product box"
 * (settings giftCardTile; public shop too).
 * Only with the gift_cards switch on.
 */
export async function giftTileOn(): Promise<boolean> {
  if (!(await isEnabled("gift_cards").catch(() => false))) return false;
  return !!(await getSettings().catch(() => null))?.giftCardTile;
}
