import { redirect } from "next/navigation";

/** Generator postów jest zakładką w Social Media. Stary adres prowadzi tam bezpośrednio. */
export default function ContentPage() {
  redirect("/social?tab=generator");
}
