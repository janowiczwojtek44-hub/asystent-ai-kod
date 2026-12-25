import type { Metadata } from "next";
import Link from "next/link";
import NightScreen from "@/app/landing/night-screen";

export const metadata: Metadata = { title: "Nie ma takiej strony", robots: { index: false } };

export default function NotFound() {
  return <NightScreen title="Pod tym adresem jest zamknięte" text="Link jest nieaktualny albo wkradła się literówka. Jeśli link przyszedł od firmy, poproś ją o nowy."><Link className="site-go" href="/">Przejdź do strony głównej</Link></NightScreen>;
}
