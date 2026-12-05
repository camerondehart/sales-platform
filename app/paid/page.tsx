import PaidClient from "./PaidClient";
import { brand } from "@/lib/brand";

export const metadata = { title: `${brand.name} · Paid` };

/** Back from Stripe after Buy now / Pay by card in the shop (lib/shopCard.ts). */
export default function PaidPage() {
  return <PaidClient />;
}
