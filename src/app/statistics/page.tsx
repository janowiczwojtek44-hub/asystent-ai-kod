import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import Link from "next/link";
import AppShell from "@/app/app-shell";
import AppIcon from "@/app/app-icon";
import PillGroup from "@/app/ui/pill-group";
import OrganizationSelectionRequired from "@/app/organization-selection-required";
import { HoursChart, WeekdayChart } from "@/app/statistics/charts";
import { WeeklySwitch } from "@/app/statistics/weekly-switch";
import { getSession } from "@/lib/supabase/session";
import { getWorkspaceContext } from "@/lib/supabase/workspace";
import { formatDuration } from "@/lib/time-saved";
import { loadTimeSaved, type JsonObject } from "@/lib/time-saved-week";
import { PERIODS, change, statsPeriod } from "@/lib/stats/period.mjs";
import { dayKey } from "@/lib/booking/time.mjs";
import { money } from "@/lib/booking/money.mjs";
import { wordsFor } from "@/lib/trades/presets.mjs";
import { pluralPl } from "@/lib/plural-pl.mjs";
import { loadGaps } from "@/lib/knowledge/gaps-server";
import { moneyByChannel } from "@/lib/stats/channels.mjs";

export const metadata = { title: "Statystyki" };

type SearchParams = Record<string, string | string[] | undefined>;
type Summary = {
  total: number; done: number; no_show: number; cancelled: number; revenue_gr: number; online: number; after_hours: number; online_hours: Array<[number, number]>;
  clients: number; returning: number; new_clients: number; messages: number; services: Array<{ name: string; count: number; revenue_gr: number }>; weekdays: number[];
};
const FEATURES = new Map([
  ["content_generation", "Pisanie postów"], ["social_post_revision", "Poprawianie postów"], ["gmail_reply_suggestion", "Odpowiedzi w skrzynce"], ["scheduled_social_suggestion", "Automatyczne propozycje postów"], ["inbox_classification", "Segregowanie wiadomości"], ["photo_description", "Opisy zdjęć"],
  ["autoreklama_generation", "Propozycje reklam (wycofane)"], ["autoreklama_revision", "Poprawianie reklam (wycofane)"], ["unclassified", "Inne"],
]);
const PLATFORMS = new Map([["facebook", "Facebook"], ["instagram", "Instagram"]]);
const one = (value: string | string[] | undefined) => (typeof value === "string" ? value : undefined);
const number = (value: unknown) => { const parsed = Number(value); return Number.isFinite(parsed) ? parsed : 0; };
const count = (value: unknown) => number(value).toLocaleString("pl-PL");
const object = (value: unknown) => (value && typeof value === "object" ? value : {}) as JsonObject;
const list = (value: unknown) => (Array.isArray(value) ? value : []) as JsonObject[];
const upper = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Przy dwóch zerach „tyle samo” nic nie wnosi. */
const differs = (value: number, before: number, format?: (value: number) => string) => Boolean(value || before) && change(value, before, format);

/** „To mniej więcej 1,6 dnia pracy.” dla okresów, w których uzbierało się co najmniej osiem godzin. */
function workdays(minutes: number) {
  const days = Math.round(minutes / 48) / 10;
  return days < 1 ? "" : `To mniej więcej ${days.toLocaleString("pl-PL")} ${Number.isInteger(days) ? pluralPl(days, ["dzień", "dni", "dni"]) : "dnia"} pracy. `;
}

export default async function StatisticsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const context = await getWorkspaceContext();
  if (context.status === "ambiguous") return <OrganizationSelectionRequired />;
  if (context.status === "incomplete") return redirect("/onboarding");
  if (context.status !== "ready" || !["owner", "admin"].includes(context.role)) return redirect("/");

  const params = await searchParams, now = new Date(), today = dayKey(now), organizationId = context.organizationId;
  const period = statsPeriod({ kind: one(params.okres), day: one(params.dzien), now, today });
  const { supabase } = await getSession();
  const summary = async (from: string, to: string) => {
    const result = await supabase?.rpc("visits_summary", { target_organization_id: organizationId, from_at: from, to_at: to });
    return result?.error ? null : (result?.data as Summary | null);
  };
  const byChannel = async (from: string, to: string) => {
    const result = await supabase?.rpc("visits_by_channel", { target_organization_id: organizationId, from_at: from, to_at: to });
    return moneyByChannel(result?.error ? [] : result?.data);
  };
  const [saved, savedBefore, visits, visitsBefore, settings, questions, channels, channelsBefore, weekly, mailbox] = supabase ? await Promise.all([
    loadTimeSaved(supabase, organizationId, period.start, period.end), loadTimeSaved(supabase, organizationId, period.compare.start, period.compare.end),
    summary(period.start, period.end), summary(period.compare.start, period.compare.end),
    supabase.from("booking_settings").select("trade,mode,online_enabled,slug").eq("organization_id", organizationId).maybeSingle().then(result => result.data),
    loadGaps(supabase, organizationId, { from: period.start, to: period.end }).catch(() => []),
    byChannel(period.start, period.end), byChannel(period.compare.start, period.compare.end),
    supabase.from("business_profiles").select("weekly_report").eq("organization_id", organizationId).maybeSingle().then(result => result.data?.weekly_report === true),
    supabase.from("organization_integrations").select("provider").eq("organization_id", organizationId).eq("connection_status", "connected").in("provider", ["google_gmail", "imap_mail", "microsoft_outlook"]).limit(1).then(result => Boolean(result.data?.length)),
  ]) : [null, null, null, null, null, [], [], [], false, false];

  const words = wordsFor(settings?.trade), stays = settings?.mode === "stays", failed = !saved || saved.failed || !visits;
  const posts = object(saved?.analytics?.posts), publications = object(saved?.analytics?.publications), ai = object(saved?.analytics?.ai);
  const published = number(publications.published), publishedBefore = number(object(savedBefore?.analytics?.publications).published);
  const work = saved?.counts || {}, workBefore = savedBefore?.counts || {};
  // Porównanie pokazujemy dopiero, gdy jest z czym porównywać: „o 12 więcej niż zero” nic nie mówi.
  const comparable = Boolean(savedBefore?.minutes || publishedBefore), comparableVisits = Boolean(visitsBefore && visitsBefore.total + visitsBefore.new_clients);
  const address = (kind: string, day?: string) => `/statistics?okres=${kind}${day ? `&dzien=${day}` : ""}`;
  const planned = visits ? visits.total - visits.done - visits.no_show : 0, met = visits ? visits.done + visits.no_show : 0;
  const busy = saved?.items.filter(item => item.count > 0).sort((a, b) => b.total - a.total) || [], longest = Math.max(1, ...busy.map(item => item.total));
  // Najlepszy kanał, o którym wiemy, że przyprowadził klientów. Bez ceny przy wizytach mówimy o ich liczbie.
  const best = channels.find(item => item.known), bestBefore = best && channelsBefore.find(item => item.key === best.key), strongest = Math.max(1, ...channels.map(item => item.revenueGr));
  const chosen = visits?.services || [], favourite = Math.max(1, ...chosen.map(item => item.count));

  return <AppShell userEmail={context.userEmail} businessName={context.businessName} industry={context.industry} role={context.role} activePath="/statistics">
    <div className="content module-page"><h1 className="sr-only">Statystyki</h1><div className="ws stats-page">
      <nav className="ws-bar" aria-label="Okres">
        <PillGroup name="stats" value={period.kind} className="stats-kinds">{PERIODS.map(([kind, label]) => <Link key={kind} href={address(kind)} aria-current={kind === period.kind ? "true" : undefined}>{label}</Link>)}</PillGroup>
        <div className="ws-tools stats-step">
          <Link className="ws-icon-button" href={address(period.kind, period.previousDay)} aria-label="Poprzedni okres"><AppIcon name="arrow-left-01" size={18} /></Link>
          <strong>{upper(period.label)}</strong>
          {period.nextDay ? <Link className="ws-icon-button" href={address(period.kind, period.nextDay)} aria-label="Następny okres"><AppIcon name="arrow-right-01" size={18} /></Link> : <span className="ws-icon-button" aria-hidden="true"><AppIcon name="arrow-right-01" size={18} /></span>}
        </div>
      </nav>
      {failed && <div className="ws-alert" role="alert"><p>Części statystyk nie udało się wczytać. Odśwież stronę za chwilę.</p></div>}

      {saved && <section className="ws-card ws-columns stats-saved" aria-labelledby="stats-saved">
        <div className="stats-part">
          <h2 id="stats-saved">{period.sentence} asystent oszczędził Ci</h2>
          <p className="stats-big">{formatDuration(saved.minutes).split(" ").map((part, index) => index % 2 ? <small key={index}>{part}</small> : <span key={index}>{part}</span>)}</p>
          <p>{workdays(saved.minutes)}{comparable && savedBefore ? `${upper(change(saved.minutes, savedBefore.minutes, formatDuration))} niż ${period.compare.label}.` : ""}</p>
          <p className="stats-note">Liczymy tylko zapisane działania asystenta i mniej minut, niż zajęłoby zrobienie tego samemu.{comparable || comparableVisits ? ` Zmiany podajemy względem okresu: ${period.compare.label}.` : ""}</p>
        </div>
        <div className="stats-part">{busy.length ? <table className="stats-bars">
          <thead className="sr-only"><tr><th scope="col">Co zrobił asystent</th><th scope="col">Ile razy</th><th scope="col">Razem</th></tr></thead>
          <tbody>{busy.map(item => <tr key={item.key}>
            <th scope="row">{item.label}<small>{item.hint}</small><i style={{ width: `${(item.total / longest) * 100}%` }} /></th>
            <td>{count(item.count)} × {item.minutes} min</td><td><b>{formatDuration(item.total)}</b></td>
          </tr>)}</tbody>
        </table> : <div className="stats-empty"><p>Licznik rusza, gdy asystent posegreguje pierwsze wiadomości, przyjmie rezerwację albo napisze post.</p><Link className="secondary-button" href="/inbox">Otwórz skrzynkę</Link></div>}</div>
      </section>}

      {settings && channels.length > 0 && <section className="ws-card ws-columns stats-saved" aria-labelledby="stats-channels">
        <div className="stats-part">
          {best ? <>
            <h2 id="stats-channels">{best.label} {best.brought}</h2>
            <p className="stats-big">{best.revenueGr ? <><span>{money(best.revenueGr).replace(/\s?zł$/, "")}</span><small>zł</small></> : <><span>{count(best.visits)}</span><small>{pluralPl(best.visits, [words.acc, words.few, words.many])}</small></>}</p>
            <p>{best.revenueGr ? `Z ${count(best.visits)} ${pluralPl(best.visits, [words.gen, words.many, words.many])}. ` : ""}{bestBefore?.revenueGr && best.revenueGr ? `${upper(change(best.revenueGr, bestBefore.revenueGr, money))} niż ${period.compare.label}.` : ""}</p>
          </> : <>
            <h2 id="stats-channels">Skąd przychodzą klienci?</h2>
            <p>Jeszcze tego nie wiemy. Kiedy piszesz z klientem, umawiaj go przyciskiem w rozmowie, a zobaczysz tu, ile przynosi Instagram, Facebook i poczta.</p>
            <p><Link className="secondary-button" href="/inbox">Otwórz skrzynkę</Link></p>
          </>}
          <p className="stats-note">Liczymy odbyte {words.few} z ceną. Źródło znamy, gdy umówisz klienta z rozmowy albo z oferty i gdy sam zarezerwuje z linku otwartego na przykład na Instagramie.</p>
        </div>
        <div className="stats-part"><table className="stats-bars">
          <thead><tr><th scope="col">Skąd</th><th scope="col">{upper(words.few)}</th><th scope="col">Przychód</th></tr></thead>
          <tbody>{channels.map(item => <tr key={item.key} className={item.known ? "" : "is-rest"}><th scope="row">{item.label}<i style={{ width: `${(item.revenueGr / strongest) * 100}%` }} /></th><td>{count(item.visits)}</td><td>{item.revenueGr ? <b>{money(item.revenueGr)}</b> : "–"}</td></tr>)}</tbody>
        </table></div>
      </section>}

      {settings && visits ? <div className="ws-card">
        <section className="stats-part" aria-labelledby="stats-visits">
          <h2 id="stats-visits">{upper(words.few)}</h2>
          <dl className="stats-figures">
            <Figure label={`Odbyte ${words.few}`} value={count(visits.done)} change={comparableVisits && differs(visits.done, visitsBefore!.done)} good={visits.done - (visitsBefore?.done || 0)}>{planned > 0 && `Jeszcze ${count(planned)} w kalendarzu`}</Figure>
            <Figure label="Przychód" value={money(visits.revenue_gr)} change={comparableVisits && differs(visits.revenue_gr, visitsBefore!.revenue_gr, money)} good={visits.revenue_gr - (visitsBefore?.revenue_gr || 0)}>Suma cen odbytych {words.many}</Figure>
            <Figure label={stays ? "Nowi goście" : "Nowi klienci"} value={count(visits.new_clients)} change={comparableVisits && differs(visits.new_clients, visitsBefore!.new_clients)} good={visits.new_clients - (visitsBefore?.new_clients || 0)}>
              {visits.clients > 0 && `Co najmniej drugi raz: ${count(visits.returning)} z ${count(visits.clients)} ${stays ? "gości" : "klientów"}`}</Figure>
            <Figure label="Nieobecności" value={count(visits.no_show)} change={comparableVisits && differs(visits.no_show, visitsBefore!.no_show)} good={(visitsBefore?.no_show || 0) - visits.no_show}>
              {met > 0 ? `${Math.round((visits.no_show / met) * 100)}% umówionych ${words.many}` : ""}</Figure>
          </dl>
        </section>
        <section className="stats-part" aria-labelledby="stats-hours">
          <h2 id="stats-hours">O której klienci rezerwują online</h2>
          {visits.online ? <>
            <p className="stats-lead">{visits.after_hours ? `Po godzinach pracy firmy: ${count(visits.after_hours)} z ${count(visits.online)}.` : `Rezerwacje online: ${count(visits.online)}, wszystkie w godzinach pracy.`}</p>
            <HoursChart hours={visits.online_hours} day={today} />
          </> : <div className="stats-empty"><p>{settings.online_enabled ? "W tym okresie nikt nie zapisał się przez stronę. Wyślij klientom link albo wydrukuj plakat z kodem QR." : "Włącz rezerwacje online, a klienci zapiszą się sami, także wieczorem i w weekend."}</p>
            <Link className="secondary-button" href={settings.online_enabled ? "/plakat" : "/calendar?zakladka=rezerwacje"}>{settings.online_enabled ? "Plakat z kodem QR" : "Włącz rezerwacje online"}</Link></div>}
        </section>
        {visits.total > 0 && <div className="ws-columns stats-pair">
          <section className="stats-part" aria-labelledby="stats-days"><h2 id="stats-days">{stays ? "Dni przyjazdu" : "Najbardziej zajęte dni"}</h2><WeekdayChart days={visits.weekdays} words={stays ? { ...words, many: "przyjazdów" } : words} /></section>
          <section className="stats-part" aria-labelledby="stats-services"><h2 id="stats-services">Co klienci wybierają</h2>
            <table className="stats-bars">
              <thead><tr><th scope="col">{stays ? "Pokój" : "Usługa"}</th><th scope="col">{upper(words.few)}</th><th scope="col">Przychód</th></tr></thead>
              <tbody>{chosen.map(item => <tr key={item.name}><th scope="row">{item.name}<i style={{ width: `${(item.count / favourite) * 100}%` }} /></th><td>{count(item.count)}</td><td>{item.revenue_gr ? money(item.revenue_gr) : "–"}</td></tr>)}</tbody>
            </table>
          </section>
        </div>}
      </div> : visits && <section className="ws-card stats-part" aria-labelledby="stats-start"><h2 id="stats-start">Wizyty, przychód i nowi klienci</h2>
        <div className="stats-empty"><p>Ustaw kalendarz (zajmie to około dwóch minut), a zobaczysz tu, ile zarabiasz na wizytach, kto wraca i w które dni masz najwięcej pracy.</p><Link className="primary-button" href="/calendar">Ustaw kalendarz</Link></div></section>}

      <div className="ws-card">
      <section className="stats-part" aria-labelledby="stats-inbox">
        <h2 id="stats-inbox">Wiadomości i posty</h2>
        <dl className="stats-figures">
          <Figure label="Posegregowane wiadomości" value={count(work.classified)} change={comparable && differs(number(work.classified), number(workBefore.classified))} />
          <Figure label="Przygotowane odpowiedzi" value={count(work.reply_drafted)} change={comparable && differs(number(work.reply_drafted), number(workBefore.reply_drafted))}>{number(work.auto_sent) > 0 && `${count(work.auto_sent)} ${pluralPl(number(work.auto_sent), ["wysłana", "wysłane", "wysłanych"])} automatycznie`}</Figure>
          <Figure label="E-maile do klientów" value={count(work.visit_messages)} change={comparable && differs(number(work.visit_messages), number(workBefore.visit_messages))}>Potwierdzenia i przypomnienia</Figure>
          <Figure label="Opublikowane posty" value={count(published)} change={comparable && differs(published, publishedBefore)} good={published - publishedBefore}>{number(posts.scheduled) > 0 && `${count(posts.scheduled)} zaplanowanych`}</Figure>
        </dl>
      </section>

      {questions.length > 0 && <section className="stats-part" aria-labelledby="stats-questions">
        <h2 id="stats-questions">O co pytali, a asystent nie wiedział</h2>
        <table className="stats-bars">
          <thead><tr><th scope="col">Pytanie</th><th scope="col">Osoby</th><th scope="col">Odpowiedź</th></tr></thead>
          <tbody>{questions.slice(0, 6).map(item => <tr key={item.ids[0]}>
            <th scope="row">{item.question}<i style={{ width: `${(item.count / questions[0].count) * 100}%` }} /></th><td>{count(item.count)}</td>
            <td>{item.status === "open" ? <Link className="text-link" href="/style#pytania">Dodaj</Link> : item.status === "answered" ? "Dodana" : "Pominięte"}</td>
          </tr>)}</tbody>
        </table>
      </section>}

      <WeeklySwitch enabled={weekly} mailbox={mailbox} />

      <details className="stats-more">
        <summary><AppIcon name="arrow-down-01" size={18} />Szczegóły: posty i zużycie AI</summary>
        <div className="ws-columns stats-pair">
          <section className="stats-part"><h3>Posty</h3>
            <dl className="stats-lines">
              <Line label="Utworzone">{count(posts.total)}</Line><Line label="Czekają na zatwierdzenie">{count(posts.pending_approval)}</Line>
              <Line label="Nieudane publikacje">{count(publications.failed)}</Line>
              {list(publications.by_platform).map(item => <Line key={String(item.platform)} label={`Opublikowane: ${PLATFORMS.get(String(item.platform)) || item.platform}`}>{count(item.published)}</Line>)}
            </dl>
            <p className="stats-note">Zasięgi i reakcje zobaczysz na Facebooku i Instagramie. Aplikacja ich nie pobiera.</p>
          </section>
          <section className="stats-part"><h3>Praca AI</h3>
            <dl className="stats-lines">
              <Line label="Zapytania do AI">{count(ai.requests)}{number(ai.failed) > 0 && `, w tym ${count(ai.failed)} nieudanych`}</Line>
              {list(ai.by_feature).map(item => <Line key={String(item.feature)} label={FEATURES.get(String(item.feature)) || String(item.feature)}>{count(item.requests)}</Line>)}
            </dl>
            <p className="stats-note">Ile odpowiedzi zostało w tym miesiącu, zobaczysz w <Link href="/integrations#model-ai">Integracjach</Link>.</p>
          </section>
        </div>
      </details>
      </div>
    </div></div>
  </AppShell>;
}

function Figure({ label, value, change: difference, good = 0, children }: { label: string; value: string; change?: string | false | null; good?: number; children?: ReactNode }) {
  return <div><dt>{label}</dt><dd><strong>{value}</strong>{difference && <span className={good > 0 ? "is-good" : good < 0 ? "is-bad" : ""}>{difference}</span>}{children && <small>{children}</small>}</dd></div>;
}
function Line({ label, children }: { label: string; children: ReactNode }) {
  return <div><dt>{label}</dt><dd>{children}</dd></div>;
}
