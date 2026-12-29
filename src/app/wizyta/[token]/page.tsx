import type { Metadata } from "next";
import Link from "next/link";
import { BRAND } from "@/lib/brand.mjs";
import { PublicFooter } from "@/app/booking/identity";
import ShortBreak from "@/app/booking/short-break";
import VisitView, { type VisitPageData } from "@/app/booking/visit-view";
import { arrivalChoices, arrivesAt, canChangeArrival } from "@/lib/booking/arrival.mjs";
import { loadOffer } from "@/lib/booking/openings-server";
import { canChangeAlone, findPublicVisit, isOpenVisit } from "@/lib/booking/public";
import QrCode from "@/app/ui/qr-code";
import { depositState, transferQr, transferTitle, waitsForDeposit } from "@/lib/booking/deposit.mjs";
import { publicPage } from "@/lib/booking/public-page";
import { roomTag } from "@/lib/booking/rooms.mjs";
import { dayKey } from "@/lib/booking/time.mjs";
import { createServiceClient } from "@/lib/supabase/service";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: { absolute: "Twoja rezerwacja" }, manifest: null, appleWebApp: null, robots: { index: false, follow: false }, openGraph: { title: "Twoja rezerwacja", description: "Szczegóły, zmiana i odwołanie terminu." }, twitter: { card: "summary", title: "Twoja rezerwacja" } };

const stamp = (iso: string) => iso.replace(/[-:]|\.\d{3}/g, "");
/** Szkic wydarzenia w Kalendarzu Google. Bez linku do wizyty, żeby nie trafił do cudzych dzienników. */
const googleHref = (title: string, company: string, from: string, to: string, location: string) => `https://calendar.google.com/calendar/render?${new URLSearchParams({ action: "TEMPLATE", text: [title, company].filter(Boolean).join(", "), dates: `${stamp(from)}/${stamp(to)}`, location, ctz: "Europe/Warsaw" })}`;

export default async function PublicVisitPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ zapisano?: string }> }) {
  const { token } = await params, { zapisano } = await searchParams, service = createServiceClient(), found = service ? await findPublicVisit(service, token).catch(() => "down" as const) : "down";
  if (found === "down") return <ShortBreak />;
  if (!found) return <main className="book-shell"><div className="book-closed"><h1>Nie znaleziono rezerwacji</h1><p>Link jest niepełny albo rezerwacja została usunięta. Skopiuj go jeszcze raz z wiadomości lub skontaktuj się z firmą.</p><Link className="secondary-button" href="/">Przejdź do {BRAND}</Link></div></main>;
  const { visit, config, enabled, ownsCard } = found, now = new Date(), page = publicPage(config), settings = config.settings!, item = config.services.find(entry => entry.id === visit.serviceId), resource = config.resources.find(entry => entry.id === visit.resourceId);
  const open = isOpenVisit(visit, now), canChange = open && enabled && canChangeAlone(visit, config, now), place = visit.kind === "stay" ? null : item?.place || (visit.address ? "client" : "onsite");
  const coming = enabled && canChangeArrival(visit, settings, now);
  const offer = open && enabled && visit.kind === "visit" ? await loadOffer(service!, visit.id).catch(() => null) : null;
  const { deposit } = visit, state = depositState(visit, now), account = settings.pay_account || "", blik = settings.pay_blik || "";
  // Numer konta widzi tylko osoba, której rezerwacja czeka na wpłatę.
  const pay = open && enabled && waitsForDeposit(visit) && (account || blik) ? { account, blik, name: settings.pay_name || page.name, title: transferTitle({ id: visit.id, kind: deposit!.kind, startsAt: visit.startsAt }) } : null;
  const code = pay && transferQr({ account, amountGr: deposit!.gr, name: pay.name, title: pay.title });
  const data: VisitPageData = {
    token, company: { name: page.name, address: page.address, phone: page.phone, logoUrl: page.logoUrl }, words: page.words, kind: visit.kind === "stay" ? "stay" : "visit", status: visit.status, title: visit.title, startsAt: visit.startsAt, endsAt: visit.endsAt, who: visit.who,
    people: visit.people, priceGr: visit.priceGr, priceFrom: Boolean(item?.price_from && item.price_gr === visit.priceGr), place, address: visit.address, resource: !resource || resource.kind === "station" ? "" : visit.roomChosen && resource.room_number ? [roomTag(resource.room_number), resource.room_note].filter(Boolean).join(", ") : resource.name, prepNote: item?.prep_note || "", rules: settings.rules, cancelWindowH: settings.cancel_window_h,
    canChange, canMove: canChange && visit.kind === "visit" && Boolean(item?.is_active), open, enabled, wantsEarlier: visit.wantsEarlier, remindersOff: ownsCard ? Boolean(visit.client?.remindersOff || visit.remindersOff) : visit.remindersOff, messages: ownsCard ? visit.email ? "all" : "" : open ? "visit" : "", horizonDays: settings.horizon_days,
    bookingPath: enabled && settings.online_enabled && settings.slug ? `/r/${settings.slug}` : "", reviewUrl: /^https:\/\//.test(config.business.reviewUrl) ? config.business.reviewUrl : "", group: (item?.capacity || 1) > 1,
    deposit: deposit && state !== "none" ? { gr: deposit.gr, kind: deposit.kind, state, dueOn: deposit.dueOn || "", sentOn: deposit.sentAt ? dayKey(deposit.sentAt) : "" } : null, pay, released: visit.cancelledBy === "deadline" && !deposit?.paidAt, depositTerms: settings.deposit_terms,
    arrival: visit.kind === "stay" && (settings.ask_arrival || visit.arrival) ? { time: visit.arrival || "", times: coming ? arrivalChoices(visit, settings, now) : [], open: coming } : null, arrivalPhone: settings.arrival_phone,
    offer, googleHref: googleHref(visit.title, page.name, arrivesAt(visit), visit.endsAt, place === "remote" ? "" : visit.address || page.address),
  };
  return <main className="book-shell"><VisitView data={data} nowIso={now.toISOString()} saved={zapisano === "mail" ? "mail" : zapisano ? "1" : ""} qr={code ? <QrCode text={code} label="Kod QR z danymi przelewu" /> : undefined} /><PublicFooter /></main>;
}
