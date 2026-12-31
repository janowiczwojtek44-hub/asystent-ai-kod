import "@/app/landing/landing.css";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { startingPrice } from "@/app/landing/compare-plans";
import DayList from "@/app/landing/day-list";
import DayStory from "@/app/landing/day-story";
import Login from "@/app/landing/login";
import { loadOffers } from "@/app/landing/offers";
import { Faq, LastCall, Plans, Trades } from "@/app/landing/parts";
import ReadyMade from "@/app/landing/ready-made";
import { Intro, SiteHeader } from "@/app/landing/site-frame";
import TradeChoice from "@/app/landing/trade-choice";
import TryBooking from "@/app/landing/try-booking";
import { getSession } from "@/lib/supabase/session";
import { bookCall, tradeByKey } from "@/lib/trades/presets.mjs";
import { storyByKey, streetFor } from "@/lib/trades/stories.mjs";
import { tidy } from "@/lib/ui/typo.mjs";
import { BRAND } from "@/lib/brand.mjs";

export const dynamic = "force-dynamic";
type Params = { params: Promise<{ branza: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const story = storyByKey((await params).branza);
  if (!story) return { title: "Nie ma takiej strony", robots: { index: false } };
  const title = `Asystent AI dla ${story.who} – ${BRAND}`, url = `/dla/${story.key}`, images = [{ url: `/og/${story.key}.jpg`, width: 1200, height: 630, alt: story.heading }];
  return { title: { absolute: title }, description: story.lead, alternates: { canonical: url }, openGraph: { type: "website", locale: "pl_PL", siteName: BRAND, url, title: story.heading, description: story.lead, images }, twitter: { card: "summary_large_image", title: story.heading, description: story.lead, images } };
}

/** Strona jednej branży: jej doba, rezerwacja na próbę i to, co czeka gotowe po założeniu konta. */
export default async function TradePage({ params }: Params) {
  const story = storyByKey((await params).branza);
  if (!story) notFound();
  const [{ user }, offers] = await Promise.all([getSession(), loadOffers()]), call = bookCall(tradeByKey(story.key)), street = streetFor(story.key), shops = street.map(key => storyByKey(key)!).map(({ key, chip, open }) => ({ key, chip, open }));
  return <TradeChoice initial={story.key}><main className="site">
    <SiteHeader signedIn={Boolean(user)} />
    <DayStory stories={[{ key: story.key, chip: story.chip, open: story.open, moments: story.moments }]} shops={shops}><Intro title={story.heading} lead={story.lead} call={call} price={startingPrice(offers)} /></DayStory>
    <section className="site-part" id="doba" aria-labelledby="day-title"><div className="site-in">
      <h2 id="day-title">Doba {story.who}, godzina po godzinie</h2>
      <p className="site-lead">Ty robisz swoje, a w tym samym czasie asystent robi resztę.</p>
      <DayList story={story} />
      <p className="site-more">Ile godzin wróci do Ciebie? <Link href="/#czas">Policz na swoich liczbach</Link></p>
    </div></section>
    <section className="site-part" id="proba" aria-labelledby="proba-title"><div className="site-in">
      <h2 id="proba-title">{call} na próbę</h2>
      <p className="site-lead">{tidy("To strona, którą dostaną Twoi klienci. Wybierz termin i zobacz, co dzieje się dalej bez Twojego udziału.")}</p>
      <TryBooking trades={[{ key: story.key, chip: story.chip }]} />
    </div></section>
    <ReadyMade trade={story.key} />
    <Plans />
    <Faq first={story.faq} />
    <Trades current={story.key} />
    <LastCall shops={street} chosen={story.key} />
    <Login />
  </main></TradeChoice>;
}
