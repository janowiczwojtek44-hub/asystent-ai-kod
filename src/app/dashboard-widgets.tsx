import Link from "next/link";
import AppIcon from "@/app/app-icon";
import FirstStepsCard, { type FirstStep } from "@/app/help/first-steps-card";
import InfoTip from "@/app/help/info-tip";
import DayCard from "@/app/day-card";
import QuestionCard from "@/app/question-card";
import type { Integration, StartData } from "@/app/start-data";
import { RowIcon } from "@/app/ui/workspace";
import { arePublicConnectorsEnabled } from "@/lib/release/public-mvp.mjs";
import { googleReconnectsWeekly } from "@/lib/integrations/gmail-access.mjs";
import { isGmailByPassword, MAIL_CHECK_MINUTES } from "@/lib/integrations/mailbox.mjs";
import { mailMatter } from "@/lib/inbox/waiting.mjs";
import { buildTodayPlan, waitingLabel, type TodayItem } from "@/lib/today/plan.mjs";
import { visitMatters } from "@/lib/today/day.mjs";
import { wordsFor } from "@/lib/trades/presets.mjs";
import { formatDay, dayKey, minutesOfDay } from "@/lib/booking/time.mjs";
import { formatDuration } from "@/lib/time-saved";
import { pluralPl } from "@/lib/plural-pl.mjs";
import { timeAgo } from "@/lib/time-ago.mjs";

/** Ile spraw pokazujemy na liście — reszta czeka w swoich zakładkach. */
const VISIBLE_ITEMS = 12;
const INBOX_PROVIDERS = ["google_gmail", "microsoft_outlook", "imap_mail", "meta", "whatsapp"];
const MAILBOX_PROVIDERS = ["google_gmail", "microsoft_outlook", "imap_mail"];
const PLATFORM_LABELS: Record<string, string> = { facebook: "Facebook", instagram: "Instagram" };

function excerpt(value: string | null, limit = 90) {
  const text = (value || "").replace(/\s+/g, " ").trim();
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text || "Bez treści";
}

function when(value: string) {
  return new Intl.DateTimeFormat("pl-PL", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Warsaw" }).format(new Date(value));
}

export default async function DashboardWidgets({ start, now, businessName, role, mark }: { start: Promise<StartData | null>; now: Date; businessName: string; role?: string; mark: string }) {
  const connectorsEnabled = arePublicConnectorsEnabled();
  const canManage = role === "owner" || role === "admin";
  const data = await start;
  if (!data) return <div className="form-message error" role="alert">Nie udało się połączyć z bazą danych. Odśwież stronę za chwilę.</div>;

  const words = wordsFor(data.day?.settings?.trade), calendar = Boolean(data.day?.settings);
  // Odpisuje właściciel albo administrator, więc tylko oni dostają sprawę „kto dalej czeka”.
  const mail = canManage && data.plan.gmail ? mailMatter({ reviews: data.reviews, rows: data.waiting as Parameters<typeof mailMatter>[0]["rows"], mailboxes: data.integrations.filter(row => row.connection_status === "connected" && MAILBOX_PROVIDERS.includes(row.provider)).length }) : null;
  const plan = buildTodayPlan({ now, mail, visits: data.day && canManage ? visitMatters(data.day, now, words) : [], cases: data.cases, waiting: data.waiting, scheduled: data.scheduled, posts: data.posts, quotes: data.quotes, integrations: data.integrations, weeklyGoogle: googleReconnectsWeekly(process.env) });
  const count = plan.items.length;
  const inboxConnected = data.integrations.some(row => row.connection_status === "connected" && INBOX_PROVIDERS.includes(row.provider));
  const background = backgroundRows(data.integrations, data.automation, inboxConnected);
  const actions = data.saved?.items.reduce((sum, item) => sum + item.count, 0) || 0;
  const setupSteps: FirstStep[] = [
    { done: true, label: "Profil firmy", why: "", href: "/company" },
    ...(data.plan.google_calendar ? [{ done: calendar, label: "Ustaw kalendarz", why: "Wybierz branżę, a usługi i godziny podpowiemy. Potem klienci mogą zapisywać się sami.", href: "/calendar" }] : []),
    { done: inboxConnected, label: data.plan.gmail ? "Połącz pocztę albo Facebooka" : "Połącz e-mail", why: data.plan.gmail ? "Wiadomości od klientów będą w jednym miejscu. Wystarczy jedno konto." : "Z tego adresu wyjdą potwierdzenia i przypomnienia o wizytach.", href: "/integrations", task: "poczta" },
    ...(data.plan.ai_generation ? [{ done: data.knowledgeFacts > 0, label: "Powiedz asystentowi o firmie", why: "Wpisz ceny, godziny i zasady. Dzięki temu odpowiada klientom zgodnie z prawdą.", href: "/style#wiedza" }] : []),
  ];

  return <div className="ws">
    <div className="ws-bar">
      <div className="today-head"><h1>{greeting(now)}, {businessName}</h1><p className="today-date">{formatDay(dayKey(now), "long")}</p></div>
      <div className="ws-tools">
        {data.plan.social_publish && <Link className="ws-tool" href="/social?tab=generator"><AppIcon name="magicpen" size={18} /><span>Utwórz post</span></Link>}
        {calendar && canManage ? <Link className="primary-button" href="/calendar?nowa=1">Dodaj {words.acc}</Link>
          : data.plan.gmail ? <Link className="primary-button" href="/inbox">Otwórz skrzynkę</Link> : <Link className="primary-button" href="/calendar">Otwórz kalendarz</Link>}
      </div>
    </div>
    {data.degraded && <div className="ws-note" role="status"><p>Część danych nie była dostępna, więc lista może być niepełna. Odśwież stronę.</p></div>}
    {canManage && <FirstStepsCard steps={setupSteps} />}
    <div className="ws-card today">
      <div className="today-main">
      {data.day && <DayCard overview={data.day} words={words} nowIso={now.toISOString()} canManage={canManage} />}
      {data.question && <QuestionCard key={data.question.ids[0]} question={data.question} mark={mark} />}
      <section className="today-sheet" aria-labelledby="today-title">
        <header className="today-sheet-head">
          <h2 id="today-title">{count ? `Na dziś: ${count} ${pluralPl(count, ["sprawa", "sprawy", "spraw"])}` : "Na dziś nic nie czeka"}</h2>
          <p>{count ? "Od najpilniejszej. Kliknij sprawę, a otworzymy właściwe miejsce."
            : plan.openMessages ? "Nic pilnego. Pilne sprawy od klientów pojawią się tutaj same."
            : inboxConnected ? data.plan.gmail ? "Wszystko załatwione. Nowe wiadomości od klientów pojawią się tutaj same." : "Wszystko załatwione. Nowe rezerwacje i zmiany terminów pojawią się tutaj same."
            : data.plan.gmail ? "Połącz pocztę albo Facebooka, a sprawy od klientów pojawią się tutaj."
            : "Połącz e-mail w Integracjach, a potwierdzenia i przypomnienia będą wychodzić same."}</p>
        </header>
        {count > 0 ? <ol className="today-list">
          {plan.items.slice(0, VISIBLE_ITEMS).map(item => <li key={item.key}><TodayRow item={item} now={now} /></li>)}
        </ol> : <div className="today-empty">
          <span className="today-empty-icon" aria-hidden="true"><AppIcon name="tick-circle" size={22} /></span>
          {inboxConnected || !connectorsEnabled
            ? <Link className="secondary-button" href={data.plan.gmail ? "/inbox" : "/calendar"}>{data.plan.gmail ? "Otwórz skrzynkę" : "Otwórz kalendarz"}</Link>
            : <Link className="primary-button" href="/integrations">Połącz skrzynkę</Link>}
        </div>}
        {count > VISIBLE_ITEMS && <p className="today-more">I jeszcze {count - VISIBLE_ITEMS}. Pokażemy je, gdy załatwisz te wyżej.</p>}
        {plan.openMessages > 0 && <Link className="today-more" href="/inbox">
          {plan.openMessages}{data.waitingFull ? "+" : ""} {count
            ? pluralPl(plan.openMessages, ["inna wiadomość czeka", "inne wiadomości czekają", "innych wiadomości czeka"])
            : pluralPl(plan.openMessages, ["wiadomość czeka", "wiadomości czekają", "wiadomości czeka"])} w Skrzynce, nic pilnego.
        </Link>}
      </section>
      </div>

      <aside className="today-side" aria-label="Podsumowanie tygodnia">
        <section className="today-saved" aria-label="Zaoszczędzony czas">
          <p>{data.saved?.sentence || "W tym tygodniu"} asystent oszczędził Ci</p>
          <strong>{formatDuration(data.saved?.minutes || 0)}</strong>
          <p>{actions ? `Za ${actions} ${pluralPl(actions, ["działanie", "działania", "działań"])}, które zrobił za Ciebie. Liczymy ostrożnie.`
            : "Licznik rusza, gdy asystent posegreguje pierwsze wiadomości albo napisze post."}</p>
          {canManage && <Link className="text-link" href={`/statistics?okres=${data.saved?.kind || "tydzien"}`}>Jak to liczymy</Link>}
        </section>

        {data.plan.social_publish && <section className="today-block" aria-labelledby="today-posts">
          <h3 id="today-posts">Najbliższe publikacje</h3>
          {data.upcoming.length ? <ul className="today-posts">{data.upcoming.map(post => <li key={post.id}>
            <time dateTime={post.scheduled_at}>{when(post.scheduled_at)}, {PLATFORM_LABELS[post.platform] || post.platform}</time>
            <span>{excerpt(post.body)}</span>
          </li>)}</ul> : <p>Nic nie jest zaplanowane.</p>}
          <Link className="text-link" href={data.upcoming.length ? "/social?tab=posts" : "/social?tab=generator"}>{data.upcoming.length ? "Wszystkie posty" : "Przygotuj post"}</Link>
        </section>}

        {data.plan.gmail && <section className="today-block" aria-labelledby="today-background">
          <h3 id="today-background">Praca w tle<InfoTip label="Co to jest praca w tle?" text="Asystent sam sprawdza pocztę co kilka minut, segreguje wiadomości i przygotowuje odpowiedzi. Nic nie wysyła bez Twojej zgody, chyba że sam włączysz automatyczne wysyłanie." /></h3>
          <ul className="today-states">{background.map(row => <li key={row.text} className="today-state"><span className={`state-dot ${row.tone}`} aria-hidden="true" />
            <div><p>{row.text}</p>{row.link && <Link className="text-link" href={row.link.href}>{row.link.label}</Link>}</div>
          </li>)}</ul>
        </section>}
      </aside>
    </div>
  </div>;
}

/** Zdarzenia: mówimy, kiedy zaszły. Pozostałe sprawy na kogoś czekają. */
const HAPPENED = new Set<TodayItem["kind"]>(["quote_opened", "quote_accepted", "scheduled_failed", "visit_cancelled", "visit_moved", "visit_new", "visit_arrival"]);

/** Ikona mówi, z którego modułu jest sprawa, zanim ktoś przeczyta tytuł. */
const ICONS: Record<TodayItem["kind"], string> = {
  reconnect: "link-2", missing_knowledge: "book", approve_reply: "message-text", owner_decision: "message-question", urgent_case: "sms", stale_cases: "messages-2", mail_check: "clock", mail_waiting: "clock",
  reply_failed: "warning-2", scheduled_failed: "warning-2", post_failed: "warning-2", posts_pending: "share", post_pending: "share",
  quote_manual: "calculator", quote_approve: "receipt-2", quote_opened: "eye", quote_accepted: "tick-circle",
  visit_pending: "calendar-1", visit_cancelled: "calendar-remove", visit_moved: "repeat-arrow", visit_new: "calendar-add", visit_deposit: "receipt-2", visits_remind: "notification", visits_arrival: "clock", visit_arrival: "clock",
};

function TodayRow({ item, now }: { item: TodayItem; now: Date }) {
  const label = waitingLabel(item.since, now);
  const wait = !label || item.kind === "reconnect" ? ""
    : HAPPENED.has(item.kind) ? (label === "przed chwilą" ? label : `${label} temu`)
    : label === "przed chwilą" ? "nowe" : `czeka ${label}`;
  return <Link className={`ws-row today-row is-${item.tone}`} href={item.href}>
    <RowIcon icon={ICONS[item.kind] || "tick-circle"} tone={item.tone === "urgent" ? "wait" : item.tone === "info" ? "idle" : "accent"} />
    <span className="ws-row-main">
      <span className="ws-row-top"><strong>{item.title}</strong>{wait && <span className="ws-row-time">{wait}</span>}</span>
      <span className="ws-row-text">{item.detail}</span>
    </span>
    <span className="today-action">{item.action}</span>
  </Link>;
}

/** Powitanie według polskiej godziny. */
function greeting(now: Date) {
  const minutes = minutesOfDay(now);
  return minutes >= 300 && minutes < 1080 ? "Dzień dobry" : "Dobry wieczór";
}

type BackgroundRow = { tone: "on" | "off" | "warn"; text: string; link?: { href: string; label: string } };
const every = (minutes: number) => minutes < 60 ? `${minutes} min` : `${minutes / 60} godz.`;

/**
 * Co asystent robi sam, opisane zgodnie z prawdą dla każdego połączenia: Gmail (automatyczne sprawdzanie),
 * poczta IMAP (synchronizacja w tle), Facebook, Instagram i WhatsApp (wiadomości przychodzą od razu).
 */
function backgroundRows(integrations: Integration[], automation: { enabled: boolean; interval_minutes: number; last_run_at: string | null } | null, inboxConnected: boolean): BackgroundRow[] {
  const rows: BackgroundRow[] = [];
  const find = (provider: string) => integrations.find(row => row.provider === provider);
  const gmail = find("google_gmail"), imap = find("imap_mail"), steadyGmail = isGmailByPassword(imap);
  if (steadyGmail && gmail?.connection_status !== "connected") { /* Gmail działa przez hasło aplikacji, opisujemy go niżej. */ }
  else if (gmail && ["reauthorization_required", "error"].includes(gmail.connection_status)) {
    rows.push({ tone: "warn", text: automation?.enabled ? "Sprawdzanie Gmaila wstrzymane — wymaga ponownego połączenia." : "Gmail wymaga ponownego połączenia.",
      link: { href: "/integrations#gmail", label: "Połącz ponownie Gmail" } });
  } else if (gmail?.connection_status === "connected") {
    rows.push(automation?.enabled
      ? { tone: "on", text: `Sprawdza Gmaila co ${every(automation.interval_minutes)}${automation.last_run_at ? `, ostatnio ${timeAgo(automation.last_run_at)}` : ""}.` }
      : { tone: "off", text: "Automatyczne sprawdzanie Gmaila jest wyłączone.", link: { href: "/inbox", label: "Włącz w Skrzynce" } });
  }
  if (imap?.connection_status === "connected") rows.push({ tone: "on", text: `Sprawdza ${steadyGmail ? "Gmaila" : "pocztę firmową"} co ${MAIL_CHECK_MINUTES} min${imap.last_synced_at ? `, ostatnio ${timeAgo(imap.last_synced_at)}` : ""}.` });
  else if (imap) rows.push({ tone: "warn", text: steadyGmail ? "Google nie przyjmuje już hasła aplikacji, więc Gmail stoi." : "Poczta firmowa wymaga ponownego połączenia.",
    link: { href: steadyGmail ? "/integrations#gmail" : "/integrations#inna-poczta", label: steadyGmail ? "Połącz ponownie Gmail" : "Połącz ponownie pocztę" } });
  const meta = find("meta");
  if (meta?.connection_status === "connected") rows.push({ tone: "on", text: "Wiadomości z Facebooka i Instagrama przychodzą od razu." });
  if (find("whatsapp")?.connection_status === "connected") rows.push({ tone: "on", text: "Wiadomości z WhatsAppa przychodzą od razu." });
  if (!rows.length) rows.push(inboxConnected ? { tone: "on", text: "Nowe wiadomości trafiają do Skrzynki." } : { tone: "off", text: "Czeka, aż połączysz skrzynkę." });
  return rows;
}
