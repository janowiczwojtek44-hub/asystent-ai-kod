import type { ReactNode } from "react";
import Link from "next/link";
import Glyph from "@/app/booking/glyph";
import SkyScene from "@/app/ui/sky-scene";
import { formatPhone, normalizePhone } from "@/lib/booking/phone.mjs";
import type { PublicPage } from "@/lib/booking/public-page";
import { BRAND_FULL } from "@/lib/brand.mjs";

export const mapHref = (address: string) => `https://www.google.com/maps/search/?${new URLSearchParams({ api: "1", query: address })}`;
const phoneHref = (phone: string) => { const number = normalizePhone(phone); return number ? `tel:${number}` : ""; };
export type Company = Pick<PublicPage, "name" | "address" | "phone" | "logoUrl">;

/** Górna część strony: niebo o wybranej porze i wizytówka firmy. */
export function Identity({ company, day, minutes, label, heading = true, children }: { company: Company; day: string; minutes: number; label?: string; heading?: boolean; children?: ReactNode }) {
  const Name = heading ? "h1" : "p", initial = company.name.replace(/[^\p{L}\p{N}]/gu, "").charAt(0).toUpperCase() || "A";
  return <header className="book-top">
    <SkyScene day={day} minutes={minutes}>{label && <span className="sky-label">{label}</span>}</SkyScene>
    <div className="book-company">
      {company.logoUrl ? <img src={company.logoUrl} alt="" referrerPolicy="no-referrer" /> : <span className="book-initial" aria-hidden="true">{initial}</span>}
      <div><Name className="book-name">{company.name}</Name>
        <p>{company.address && <a href={mapHref(company.address)} target="_blank" rel="noopener noreferrer"><Glyph name="pin" size={16} />{company.address}</a>}{company.phone && phoneHref(company.phone) && <a href={phoneHref(company.phone)}><Glyph name="phone" size={16} />{formatPhone(normalizePhone(company.phone))}</a>}</p></div>
    </div>
    {children}
  </header>;
}

/** Stopka stron publicznych: skąd ta strona i jak mieć taką samą. */
export function PublicFooter({ what = "Rezerwacje" }: { what?: string }) {
  return <footer className="book-foot"><p>{what} obsługuje <Link href="/">{BRAND_FULL}</Link>. Prowadzisz firmę? <Link href="/">Zobacz, jak to działa</Link></p><p><Link href="/polityka-prywatnosci">Polityka prywatności</Link></p></footer>;
}
