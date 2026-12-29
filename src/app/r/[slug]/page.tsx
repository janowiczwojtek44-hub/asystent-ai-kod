import { cache } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { BRAND } from "@/lib/brand.mjs";
import BookingPage from "@/app/booking/booking-page";
import { PublicFooter } from "@/app/booking/identity";
import ShortBreak from "@/app/booking/short-break";
import { fitInto, photoHref, PHOTO_SIZES } from "@/lib/booking/photos.mjs";
import { findPublicPage } from "@/lib/booking/public";
import { publicPage } from "@/lib/booking/public-page";
import { createServiceClient } from "@/lib/supabase/service";

export const dynamic = "force-dynamic";
type Props = { params: Promise<{ slug: string }> };
const load = cache(async (slug: string) => {
  const service = createServiceClient();
  if (!service) return "down";
  try { const found = await findPublicPage(service, slug); return found && publicPage(found.config); } catch { return "down"; }
});

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const page = await load((await params).slug);
  if (!page || page === "down") return { title: { absolute: "Rezerwacja online" }, manifest: null, robots: { index: false, follow: false } };
  const title = `${page.name} – rezerwacja online`, description = (page.intro || `Wybierz wolny termin i zarezerwuj bez dzwonienia. ${page.address}`).slice(0, 180).trim();
  // Link wysłany w wiadomości pokazuje własne zdjęcie firmy, a bez niego obrazek branży. Pionowe zdjęcie komunikatory obcinają,
  // a WhatsApp pomija pliki powyżej 600 KB, więc idzie mniejszy rozmiar.
  const own = [...page.rooms, ...page.services].map(item => item.photos[0]).find(photo => photo && photo.width >= photo.height);
  const images = [own ? { url: photoHref(own.id, true), ...fitInto(own.width, own.height, PHOTO_SIZES.small.side), alt: page.name } : { url: `/og/r-${page.trade}.jpg`, width: 1200, height: 630, alt: "Rezerwacja online" }];
  return { title: { absolute: title }, description, manifest: null, appleWebApp: null, alternates: { canonical: `/r/${page.slug}` }, openGraph: { type: "website", locale: "pl_PL", url: `/r/${page.slug}`, siteName: page.name, title, description, images }, twitter: { card: "summary_large_image", title, description, images } };
}

export default async function PublicBookingPage({ params }: Props) {
  const page = await load((await params).slug);
  if (page === "down") return <ShortBreak />;
  if (!page) return <main className="book-shell"><div className="book-closed"><h1>Ta strona rezerwacji nie działa</h1><p>Sprawdź, czy link jest cały, albo skontaktuj się z firmą bezpośrednio.</p><Link className="secondary-button" href="/">Przejdź do {BRAND}</Link></div></main>;
  return <main className="book-shell"><BookingPage page={page} nowIso={new Date().toISOString()} /><PublicFooter /></main>;
}
