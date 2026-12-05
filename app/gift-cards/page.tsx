import { brand } from "@/lib/brand";
import { redirect } from "next/navigation";
import { getApprovedVisitor } from "@/lib/auth";
import { isEnabled } from "@/lib/flags";
import { getSettings } from "@/lib/settings";
import { DEFAULT_GIFT_BONUS } from "@/lib/giftCardRules";
import Scene from "@/app/components/Scene";
import GiftCardsClient from "./GiftCardsClient";
import { shopCardOn } from "@/lib/shopCard";

export const metadata = {
  title: `Gift cards · ${brand.members}`,
  description: `Send a ${brand.shortName} gift card for a birthday, the holidays, or just because.`,
};

export const dynamic = "force-dynamic";

// Members buy here, and public visitors too: the public
// shop's Gift card box opens this page. Visitors give their own name and email,
// get no bonus credit (it lives in a member account) and no custom designs.
export default async function GiftCardsPage() {
  if (!(await isEnabled("gift_cards").catch(() => false))) redirect("/retail");
  const user = await getApprovedVisitor();
  // Buy now by card / Apple Pay (card_payments switch + Stripe keys).
  const cardPay = await shopCardOn();
  const s = await getSettings();
  if (!user) {
    return (
      <>
        <Scene variant="soft" />
        <GiftCardsClient userName="" bonus={{ ...DEFAULT_GIFT_BONUS, enabled: false }} guest cardPay={cardPay} />
      </>
    );
  }
  const designer = await isEnabled("gift_card_designer").catch(() => false);
  const bonus = {
    enabled: s.giftBonusEnabled ?? DEFAULT_GIFT_BONUS.enabled,
    per: s.giftBonusPer ?? DEFAULT_GIFT_BONUS.per,
    step: s.giftBonusStep ?? DEFAULT_GIFT_BONUS.step,
    max: s.giftBonusMax ?? DEFAULT_GIFT_BONUS.max,
  };
  return (
    <>
      <Scene variant="soft" />
      <GiftCardsClient userName={user.name} bonus={bonus} designer={designer} cardPay={cardPay} />
    </>
  );
}
