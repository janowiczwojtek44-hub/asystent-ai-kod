// „Plan dnia” na ekranie Start: jedna lista spraw, które czekają na właściciela,
// w kolejności, w jakiej warto je załatwić. Tylko z zapisanych danych — bez AI, bez kosztów.
import { isNoiseCase } from "../inbox/automated.mjs";
import { groupConversations, onePerConversation } from "../inbox/conversation.mjs";
import { pluralPl } from "../plural-pl.mjs";
import { isGmailByPassword } from "../integrations/mailbox.mjs";

const MISSING_KNOWLEDGE = "ai_missing_knowledge";
const WEEK_MS = 7 * 86400000;
const HOT_QUOTE_MS = 48 * 3600000;
/** Sprawy ze Skrzynki starsze niż tydzień zbieramy w jedną pozycję — nie zajmują stale góry listy. */
const STALE_MS = WEEK_MS;
const COMMENT_CHANNELS = new Set(["facebook_comments", "instagram_comments"]);
/** Odpowiedź do klienta nie wyszła: błąd wysyłki albo nieznany wynik. */
const FAILED_REPLY = new Set(["failed", "unknown"]);
/** Odpowiedź wysłana albo zaplanowana — sprawa nie czeka już na właściciela. */
const HANDLED_REPLY = new Set(["sent", "approved"]);
const TONE_ORDER = { urgent: 0, normal: 1, info: 2 };

const CONNECTIONS = {
  google_gmail: { label: "Gmail", href: "/integrations#gmail", lost: "Bez tego nie zobaczysz nowych maili." },
  google_calendar: { label: "Kalendarz Google", href: "/integrations#kalendarz", lost: "Bez tego zajęte godziny z Google nie blokują rezerwacji online." },
  meta: { label: "Facebooka", href: "/integrations#facebook", lost: "Bez tego nie zobaczysz wiadomości z Messengera i Instagrama." },
  microsoft_outlook: { label: "Outlook", href: "/integrations#outlook", lost: "Bez tego nie zobaczysz nowych maili." },
  imap_mail: { label: "pocztę", href: "/integrations#inna-poczta", lost: "Bez tego nie zobaczysz nowych maili." },
  whatsapp: { label: "WhatsApp", href: "/integrations", lost: "Bez tego nie zobaczysz wiadomości z WhatsAppa." },
};
const PLATFORMS = { facebook: "Facebooka", instagram: "Instagrama" };
const PLATFORM_WHERE = { facebook: "Na Facebooku", instagram: "Na Instagramie" };

const time = value => {
  const parsed = value ? Date.parse(value) : NaN;
  return Number.isFinite(parsed) ? parsed : null;
};

function excerpt(value, limit = 110) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
}

function senderName(item) {
  const sender = String(item.sender || "").trim();
  if (!sender || /^\d{6,}$/.test(sender)) return "klient";
  return sender.replace(/\s*<[^>]*>\s*$/, "").replace(/^"|"$/g, "").trim() || sender;
}

/** „czeka 5 godz.” — ile czasu minęło, po polsku i zaokrąglone w dół. */
export function waitingLabel(since, now = new Date()) {
  const at = time(since);
  if (at === null) return "";
  const minutes = Math.max(0, Math.floor((now.getTime() - at) / 60000));
  if (minutes < 15) return "przed chwilą";
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} godz.`;
  const days = Math.floor(hours / 24);
  return days === 1 ? "1 dzień" : `${days} dni`;
}

/** Otwarta wiadomość od człowieka: nie załatwiona, bez wysłanej lub zaplanowanej odpowiedzi, nie spam i nie powiadomienie. */
export function isOpenCase(row) {
  return Boolean(row) && row.status !== "resolved" && !HANDLED_REPLY.has(row.reply_status) && !isNoiseCase(row);
}

/** Sprawa, która czeka na właściciela — trafia na listę „Na dziś”. */
export function isActionableCase(row) {
  // Brakująca informacja jest już dopisana, a asystent właśnie pisze odpowiedź: właściciel nie ma tu nic do zrobienia.
  if (row?.last_error_code === MISSING_KNOWLEDGE && row.needs_ai_reply) return false;
  return isOpenCase(row) && (row.last_error_code === MISSING_KNOWLEDGE || row.reply_status === "suggested" || FAILED_REPLY.has(row.reply_status)
    || row.status === "owner_decision" || (row.priority || 0) >= 80);
}

/** Te same warunki co isActionableCase jako filtr PostgREST (.or) — Start pobiera z bazy tylko takie sprawy. */
export const ACTIONABLE_CASES_FILTER = `last_error_code.eq.${MISSING_KNOWLEDGE},reply_status.in.(suggested,failed,unknown),status.eq.owner_decision,priority.gte.80`;

/** Ile rozmów czeka w Skrzynce, choć nic w nich nie jest pilne. Kilka wiadomości od jednej osoby to jedna rozmowa. Maile z przeglądu skrzynki mają własną pozycję. */
export function countWaitingMessages(rows = []) {
  return groupConversations(rows.filter(row => isOpenCase(row) && !row.in_review)).filter(group => !group.messages.some(isActionableCase)).length;
}

/**
 * Lista spraw na dziś. Kolejność: zerwane połączenia (0), pilne i zepsute: brak wiedzy AI, niewysłane odpowiedzi,
 * decyzje właściciela, wysoki priorytet, nieudane posty (1), szkice i wyceny do zatwierdzenia (2), posty (3),
 * sprawy starsze niż tydzień (4), ciepłe oferty (5); w każdej grupie najpierw
 * pilne, potem najdłużej czekające. Sprawy z kalendarza (`visits`) przychodzą z gotową kolejnością z `visitMatters`,
 * a osoby czekające od dawna (`mail`) jako jedna pozycja z `mailMatter`.
 */
export function buildTodayPlan({ now = new Date(), cases = [], waiting, scheduled = [], posts = [], quotes = [], integrations = [], visits = [], mail = null, weeklyGoogle = false } = {}) {
  const items = [...visits, ...(mail ? [mail] : [])];
  const add = (rank, item) => items.push({ rank, tone: "normal", ...item });
  const nowMs = now.getTime();

  for (const row of integrations) {
    // Gmail połączony hasłem aplikacji nazywamy Gmailem i prowadzimy do jego karty.
    const steadyGmail = isGmailByPassword(row), info = steadyGmail ? CONNECTIONS.google_gmail : CONNECTIONS[row.provider];
    if (!info || (row.provider === "google_gmail" && row.connection_status !== "connected" && integrations.some(isGmailByPassword))) continue;
    // Świadome rozłączenie Facebooka (disconnect_meta czyści wybraną stronę) to nie awaria — nie przypominamy.
    if (row.provider === "meta" && row.connection_status === "reauthorization_required" && !row.selected_meta_page_id) continue;
    const broken = row.connection_status === "reauthorization_required" || row.connection_status === "error";
    const connectedAt = time(row.connected_at);
    const weekly = !broken && weeklyGoogle && row.connection_status === "connected" && row.provider.startsWith("google_")
      && connectedAt !== null && connectedAt + WEEK_MS <= nowMs;
    if (!broken && !weekly) continue;
    add(0, {
      key: `reconnect:${row.provider}`, kind: "reconnect", tone: "urgent", title: `Połącz ponownie ${info.label}`,
      detail: `${weekly ? "Google wymaga tego co 7 dni." : steadyGmail ? "Google nie przyjmuje już hasła aplikacji." : "Połączenie wygasło."} ${info.lost}`,
      since: weekly ? new Date(connectedAt + WEEK_MS).toISOString() : null, href: info.href, action: "Połącz ponownie",
    });
  }

  // Wiadomości od klientów. Pilne (brak wiedzy AI, odpowiedź, która nie wyszła, decyzja właściciela,
  // wysoki priorytet) mają pierwszeństwo przed zwykłymi szkicami — nawet gdy szkic jest już gotowy.
  const stale = [];
  const listedCases = new Set();
  // Jedna pozycja na rozmowę, do najnowszej wiadomości: odpowiedź i tak będzie jedna.
  for (const row of onePerConversation(cases.filter(row => isActionableCase(row) && (!row.in_review || FAILED_REPLY.has(row.reply_status))))) {
    const since = row.received_at || row.updated_at || null;
    const who = senderName(row);
    const hasDraft = row.reply_status === "suggested";
    const base = { key: `case:${row.id}`, since,
      href: COMMENT_CHANNELS.has(row.channel) ? "/social?tab=comments" : `/inbox?case=${encodeURIComponent(row.id)}` };
    let rank = 1;
    let item;
    if (row.last_error_code === MISSING_KNOWLEDGE) {
      item = { ...base, kind: "missing_knowledge", tone: "urgent", title: `Uzupełnij odpowiedź: ${who}`,
        detail: "AI nie zna odpowiedzi. Dopisz brakującą informację, a resztę przygotuje samo.", action: "Uzupełnij" };
    } else if (FAILED_REPLY.has(row.reply_status)) {
      item = { ...base, kind: "reply_failed", tone: "urgent", title: `Odpowiedź nie została wysłana: ${who}`,
        detail: row.reply_status === "unknown" ? "Nie wiemy, czy wiadomość dotarła. Sprawdź i w razie potrzeby wyślij ponownie."
          : "Wysyłka się nie udała. Sprawdź powód i wyślij ponownie.", action: "Sprawdź" };
    } else if (row.status === "owner_decision") {
      item = { ...base, kind: "owner_decision", tone: "urgent", title: `Twoja decyzja: ${who}`,
        detail: excerpt(row.important_reason || row.summary || row.subject) || "Ta sprawa wymaga Twojej decyzji.", action: hasDraft ? "Sprawdź i wyślij" : "Otwórz" };
    } else if ((row.priority || 0) >= 80) {
      const about = excerpt(row.summary || row.subject, 80);
      item = { ...base, kind: "urgent_case", tone: "urgent", title: `Pilne: ${who}`,
        detail: hasDraft ? `Szkic odpowiedzi jest gotowy.${about ? ` ${about}` : ""}` : about || "Pilna wiadomość.", action: hasDraft ? "Sprawdź i wyślij" : "Otwórz" };
    } else {
      rank = 2;
      item = { ...base, kind: "approve_reply", title: `Zatwierdź odpowiedź: ${who}`,
        detail: excerpt(row.summary || row.subject) || "Szkic odpowiedzi jest gotowy.", action: "Sprawdź i wyślij" };
    }
    listedCases.add(row.id);
    const sinceMs = time(since);
    if (sinceMs !== null && nowMs - sinceMs > STALE_MS) stale.push(item);
    else add(rank, item);
  }
  if (stale.length) {
    const oldest = stale.map(item => item.since).sort((a, b) => time(a) - time(b))[0];
    add(4, { key: "cases:stale", kind: "stale_cases", count: stale.length,
      title: `${stale.length} ${pluralPl(stale.length, ["starsza sprawa czeka", "starsze sprawy czekają", "starszych spraw czeka"])} ponad tydzień`,
      detail: "Jeśli odpowiedź poszła już inną drogą, oznacz sprawę w Skrzynce jako załatwioną — zniknie z tej listy.",
      since: oldest, href: "/inbox", action: "Przejrzyj" });
  }
  const openMessages = countWaitingMessages(waiting ?? cases);

  // Zaplanowane wiadomości, które nie wyszły o czasie (bez dublowania sprawy, która już jest na liście).
  const notices = [];
  for (const row of scheduled) {
    if (row.status !== "failed" || (row.case_id && listedCases.has(row.case_id))) continue;
    if (row.kind === "notice") { notices.push(row); continue; }
    if (row.kind === "visit") {
      add(1, { key: `scheduled:${row.id}`, kind: "scheduled_failed", tone: "urgent", title: `E-mail o wizycie nie wyszedł: ${row.recipient || "klient"}`,
        detail: "Sprawdź połączenie skrzynki. Do klienta możesz od razu napisać SMS-em z karty wizyty.", since: row.updated_at || row.send_at || null, href: row.visit_id ? `/calendar?wizyta=${encodeURIComponent(row.visit_id)}` : "/calendar", action: "Sprawdź" });
      continue;
    }
    add(1, { key: `scheduled:${row.id}`, kind: "scheduled_failed", tone: "urgent", title: `Zaplanowana wiadomość nie wyszła: ${row.recipient || "klient"}`,
      detail: "Wysyłka o zaplanowanej godzinie się nie udała. Sprawdź powód i wyślij ponownie albo anuluj.",
      since: row.updated_at || row.send_at || null, href: row.case_id ? `/inbox?case=${encodeURIComponent(row.case_id)}` : "/inbox", action: "Sprawdź" });
  }

  if (notices.length) add(1, { key: "scheduled:notices", kind: "scheduled_failed", tone: "urgent", title: "Powiadomienia o wizytach nie dochodzą do Ciebie",
    detail: "Sprawdź połączenie skrzynki. Same wizyty są bezpieczne w kalendarzu.", since: notices[0].updated_at || notices[0].send_at || null, href: "/integrations", action: "Sprawdź" });

  for (const row of posts) {
    if (row.status !== "failed") continue;
    add(1, { key: `post:${row.id}`, kind: "post_failed", tone: "urgent", title: "Post nie został opublikowany",
      detail: excerpt(`${PLATFORM_WHERE[row.platform] ? `${PLATFORM_WHERE[row.platform]}: ` : ""}${row.body || ""}`, 120),
      since: row.updated_at || row.created_at || null, href: "/social?tab=posts", action: "Popraw" });
  }
  const pending = posts.filter(row => row.status === "pending_approval")
    .sort((a, b) => (time(a.updated_at || a.created_at) ?? nowMs) - (time(b.updated_at || b.created_at) ?? nowMs));
  if (pending.length > 2) {
    add(3, { key: "posts:pending", kind: "posts_pending", count: pending.length,
      title: `${pending.length} ${pluralPl(pending.length, ["propozycja posta czeka", "propozycje postów czekają", "propozycji postów czeka"])} na zatwierdzenie`,
      detail: "Asystent przygotował je sam. Przejrzyj, popraw i zaplanuj jednym kliknięciem.",
      since: pending[0].updated_at || pending[0].created_at || null, href: "/social?tab=posts", action: "Przejrzyj" });
  } else for (const row of pending) {
    add(3, { key: `post:${row.id}`, kind: "post_pending", title: `Zatwierdź post na ${PLATFORMS[row.platform] || "Facebooka"}`,
      detail: excerpt(row.body) || "Propozycja posta.", since: row.updated_at || row.created_at || null, href: "/social?tab=posts", action: "Przejrzyj" });
  }

  for (const row of quotes) {
    const href = `/quotes/${encodeURIComponent(row.id)}`;
    if (row.status === "wymaga_recznej_wyceny") {
      add(2, { key: `quote:${row.id}`, kind: "quote_manual", title: `Wyceń ręcznie: ${row.service_name || row.customer_name || "zapytanie"}`,
        detail: row.customer_name ? `Klient: ${row.customer_name}. W cenniku brakuje ceny.` : "W cenniku brakuje ceny dla tego zapytania.",
        since: row.created_at || null, href, action: "Wyceń" });
    } else if (row.status === "do_zatwierdzenia") {
      add(2, { key: `quote:${row.id}`, kind: "quote_approve", title: `Zatwierdź wycenę: ${row.customer_name || row.service_name || "klient"}`,
        detail: row.service_name ? `${row.service_name}. Wycena jest gotowa do wysłania.` : "Wycena jest gotowa do wysłania.",
        since: row.created_at || null, href, action: "Sprawdź wycenę" });
    } else if (row.status === "zaakceptowana") {
      if (row.visits?.length) continue;
      add(2, { key: `quote:${row.id}`, kind: "quote_accepted", title: `Klient przyjął ofertę: ${row.customer_name || row.service_name || "klient"}`,
        detail: row.service_name ? `${row.service_name}. Umów termin, póki sprawa jest świeża.` : "Umów termin, póki sprawa jest świeża.",
        since: row.responded_at || null, href, action: "Umów termin" });
    } else if (row.status === "otwarta" && !row.responded_at) {
      const opened = time(row.opened_at);
      if (opened === null || nowMs - opened > HOT_QUOTE_MS) continue;
      add(5, { key: `quote:${row.id}`, kind: "quote_opened", tone: "info", title: `Klient oglądał ofertę: ${row.customer_name || "klient"}`,
        detail: "To dobry moment, żeby zadzwonić albo dopytać, czy wszystko jasne.", since: row.opened_at, href, action: "Zobacz ofertę" });
    }
  }

  items.sort((a, b) => a.rank - b.rank || TONE_ORDER[a.tone] - TONE_ORDER[b.tone] || (time(a.since) ?? nowMs) - (time(b.since) ?? nowMs));
  for (const item of items) delete item.rank;
  return { items, openMessages };
}
