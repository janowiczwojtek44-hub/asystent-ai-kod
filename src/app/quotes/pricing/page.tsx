import { redirect } from "next/navigation";

/** Cennik jest teraz na stronie /quotes. Stary adres przekierowuje. */
export default function PricingPage() {
  redirect("/quotes");
}
