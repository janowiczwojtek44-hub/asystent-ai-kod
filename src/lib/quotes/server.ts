import "server-only";
import { appUrl } from "@/lib/app-url.mjs";
import { createHmac, createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { calculateQuote, describeTotal, formatPln, serviceFromRow, type QuoteService } from "@/lib/quotes/engine.mjs";
import { replyToCase } from "@/lib/inbox/send";
import { isOutage, SHORT_BREAK } from "@/lib/outage";

export const QUOTE_STATUSES = ["szkic", "do_zatwierdzenia", "wyslana", "otwarta", "zaakceptowana", "odrzucona", "wygasla", "wymaga_recznej_wyceny"] as const;
export type QuoteStatus = typeof QUOTE_STATUSES[number];
export const STATUS_LABELS: Record<QuoteStatus, string> = {
  szkic: "Zbieranie danych", do_zatwierdzenia: "Do zatwierdzenia", wyslana: "Wysłana", otwarta: "Otwarta przez klienta",
  zaakceptowana: "Zaakceptowana", odrzucona: "Odrzucona", wygasla: "Wygasła", wymaga_recznej_wyceny: "Wymaga ręcznej wyceny",
};
/** Statuses in which the customer may see the offer behind the public link. */
export const PUBLIC_STATUSES: QuoteStatus[] = ["wyslana", "otwarta", "zaakceptowana", "odrzucona", "wygasla"];

export type QuoteSettings = {
  minOrderGr: number; validityDays: number; approvalRequired: boolean; followupDays: number | null;
  paymentTerms: string; offerNotes: string; taxId: string; bankAccount: string; logoUrl: string | null;
};
export const DEFAULT_QUOTE_SETTINGS: QuoteSettings = { minOrderGr: 0, validityDays: 14, approvalRequired: true, followupDays: null, paymentTerms: "", offerNotes: "", taxId: "", bankAccount: "", logoUrl: null };

export type QuoteRow = {
  id: string; organization_id: string; number: string; status: QuoteStatus; service_id: string | null; service_name: string;
  customer_name: string; customer_contact: string; channel: string; inbox_case_id: string | null; thread_key: string | null;
  request_summary: string; params: Record<string, unknown>; missing_params: string[]; lines: Array<{ label: string; amountGr: number }>;
  vat_bp: number | null; net_gr: number | null; vat_gr: number | null; gross_gr: number | null; range_min_gross_gr: number | null;
  manual_price: boolean; notes: string; customer_message: string; valid_until: string | null; sent_at: string | null; opened_at: string | null;
  responded_at: string | null; followup_sent_at: string | null; created_at: string; updated_at: string;
};
export const QUOTE_COLUMNS = "id,organization_id,number,status,service_id,service_name,customer_name,customer_contact,channel,inbox_case_id,thread_key,request_summary,params,missing_params,lines,vat_bp,net_gr,vat_gr,gross_gr,range_min_gross_gr,manual_price,notes,customer_message,valid_until,sent_at,opened_at,responded_at,followup_sent_at,created_at,updated_at";

export function appBaseUrl() {
  return appUrl();
}

function linkSecret() {
  const secret = process.env.QUOTE_LINK_SECRET?.trim() || process.env.OAUTH_TOKEN_ENCRYPTION_KEY?.trim();
  if (!secret || secret.length < 32) throw new Error("quote_link_secret_missing");
  return secret;
}

/**
 * Public link token: HMAC-SHA256 of the quote id (32 bytes, base64url). It is
 * unguessable without the server secret and can be regenerated for follow-ups,
 * while the database keeps only its SHA-256 hash.
 */
export function quoteLinkToken(quoteId: string) {
  return createHmac("sha256", linkSecret()).update(`quote-link:v1:${quoteId}`).digest("base64url");
}
export function hashQuoteToken(token: string) { return createHash("sha256").update(token).digest("hex"); }
export function quoteLink(quoteId: string) { return `${appBaseUrl()}/oferta/${quoteLinkToken(quoteId)}`; }
export const isWellFormedToken = (token: string) => /^[A-Za-z0-9_-]{43}$/.test(token);

export function settingsFromRow(row: Record<string, unknown> | null | undefined): QuoteSettings {
  if (!row) return { ...DEFAULT_QUOTE_SETTINGS };
  return {
    minOrderGr: Number(row.min_order_gr) || 0, validityDays: Number(row.validity_days) || 14, approvalRequired: row.approval_required !== false,
    followupDays: row.followup_days == null ? null : Number(row.followup_days), paymentTerms: String(row.payment_terms || ""), offerNotes: String(row.offer_notes || ""),
    taxId: String(row.tax_id || ""), bankAccount: String(row.bank_account || ""), logoUrl: row.logo_url ? String(row.logo_url) : null,
  };
}

export async function loadPricing(db: SupabaseClient, organizationId: string, { activeOnly = true } = {}) {
  let query = db.from("quote_services").select("*").eq("organization_id", organizationId).order("sort_order").order("created_at");
  if (activeOnly) query = query.eq("active", true);
  const [{ data: rows }, { data: settingsRow }] = await Promise.all([
    query, db.from("quote_settings").select("*").eq("organization_id", organizationId).maybeSingle(),
  ]);
  const services: QuoteService[] = [];
  for (const row of rows || []) { try { services.push(serviceFromRow(row)); } catch { /* invalid rows are skipped, never priced */ } }
  return { services, settings: settingsFromRow(settingsRow), rows: rows || [] };
}

export async function addQuoteEvent(db: SupabaseClient, organizationId: string, quoteId: string, eventType: string, details: Record<string, unknown> = {}, actorUserId: string | null = null) {
  await db.from("quote_events").insert({ organization_id: organizationId, quote_id: quoteId, event_type: eventType, details, actor_user_id: actorUserId });
}

/** Oferta wysłana, na którą klient jeszcze nie odpowiedział. */
const UNDECIDED: QuoteStatus[] = ["wyslana", "otwarta"];
/** Oferta z ceną, na którą klient jeszcze nie odpowiedział. */
const UNANSWERED: QuoteStatus[] = ["do_zatwierdzenia", "wyslana", "otwarta"];

/**
 * Umówiony termin to zgoda na ofertę. Bez tego klient z umówioną wizytą dostawałby przypomnienia, żeby odpowiedział.
 * Odrzuconej i wygasłej oferty nie ruszamy. Zwraca true, gdy oferta właśnie zmieniła stan.
 */
export async function acceptQuoteForVisit(db: SupabaseClient, organizationId: string, quoteId: string, visitId: string, actorUserId: string, now = new Date()) {
  const { data: before } = await db.from("quotes").select("status").eq("organization_id", organizationId).eq("id", quoteId).maybeSingle();
  const { data } = await db.from("quotes").update({ status: "zaakceptowana", responded_at: now.toISOString(), updated_at: now.toISOString() })
    .eq("organization_id", organizationId).eq("id", quoteId).in("status", UNANSWERED).select("id");
  if (!data?.length) return false;
  await addQuoteEvent(db, organizationId, quoteId, "accepted_by_owner", { visit_id: visitId, previous: before?.status }, actorUserId);
  return true;
}

/**
 * „Cofnij” tuż po zapisie usuwa wizytę, więc cofa też zgodę na ofertę, jeśli dała ją właśnie ta wizyta.
 * Odwołanie wizyty oferty nie rusza: klient wtedy naprawdę się zgodził. Zwraca true, gdy oferta wróciła do poprzedniego stanu.
 */
export async function reopenQuoteAfterVisit(db: SupabaseClient, organizationId: string, quoteId: string, visitId: string, actorUserId: string, now = new Date()) {
  const { data: events } = await db.from("quote_events").select("details").eq("organization_id", organizationId).eq("quote_id", quoteId)
    .eq("event_type", "accepted_by_owner").order("created_at", { ascending: false }).limit(1);
  const { visit_id: cause, previous } = (events?.[0]?.details || {}) as { visit_id?: string; previous?: QuoteStatus };
  if (cause !== visitId || !previous || !UNANSWERED.includes(previous)) return false;
  const { data: others, error } = await db.from("visits").select("id").eq("organization_id", organizationId).eq("quote_id", quoteId).limit(1);
  if (error || others?.length) return false;
  const { data } = await db.from("quotes").update({ status: previous, responded_at: null, updated_at: now.toISOString() })
    .eq("organization_id", organizationId).eq("id", quoteId).eq("status", "zaakceptowana").select("id");
  if (!data?.length) return false;
  await addQuoteEvent(db, organizationId, quoteId, "acceptance_undone", { visit_id: visitId }, actorUserId);
  return true;
}

/** Kwota, na którą klient się zgadza, w postaci do porównania: strona oferty odsyła ją przy akceptacji. */
export const offerTotal = (quote: Pick<QuoteRow, "gross_gr" | "range_min_gross_gr">) => `${quote.range_min_gross_gr ?? ""}:${quote.gross_gr ?? ""}`;

export function totalLabel(quote: Pick<QuoteRow, "gross_gr" | "range_min_gross_gr">) {
  if (quote.gross_gr == null) return "do ustalenia";
  return quote.range_min_gross_gr != null && quote.range_min_gross_gr !== quote.gross_gr
    ? `od ${formatPln(quote.range_min_gross_gr)} do ${formatPln(quote.gross_gr)} brutto` : `${formatPln(quote.gross_gr)} brutto`;
}

export function customerQuoteMessage(quote: QuoteRow, businessName: string, link: string) {
  const until = quote.valid_until ? new Intl.DateTimeFormat("pl-PL", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Warsaw" }).format(new Date(quote.valid_until)) : "";
  return [
    "Dzień dobry,",
    `przygotowaliśmy wycenę: ${quote.service_name || "usługa"} — ${totalLabel(quote)}.`,
    `Szczegóły, PDF i akceptacja oferty: ${link}`,
    until ? `Oferta jest ważna do ${until}.` : "",
    "Jeśli coś jest niejasne, wystarczy kliknąć „Mam pytanie” albo odpisać na tę wiadomość.",
    businessName ? `Pozdrawiamy, ${businessName}` : "",
  ].filter(Boolean).join("\n");
}

/** Applies a priced result to a quote row (frozen copy of lines and amounts). */
export function pricedFields(result: Extract<ReturnType<typeof calculateQuote>, { ok: true }>) {
  return {
    params: result.values, missing_params: [], lines: result.lines.map(line => ({ label: line.label, amountGr: line.amountGr })),
    vat_bp: result.vatBp, net_gr: result.netGr, vat_gr: result.vatGr, gross_gr: result.grossGr,
    range_min_gross_gr: result.range ? result.range.min.grossGr : null,
  };
}

/**
 * Sends (or re-sends) an approved quote. When it came from the inbox, the
 * message goes back through the same channel; otherwise the quote is marked
 * as sent and the owner gets the link to share.
 */
export async function sendQuote(service: SupabaseClient, organizationId: string, actorUserId: string | null, quoteId: string, { automated = false, followup = false } = {}) {
  const down = { ok: false as const, status: 503, code: "database_unavailable", outcome: "retryable" as const, message: SHORT_BREAK };
  const { data: quote, error } = await service.from("quotes").select(QUOTE_COLUMNS).eq("organization_id", organizationId).eq("id", quoteId).maybeSingle<QuoteRow>();
  if (isOutage(error)) return down;
  if (!quote) return { ok: false as const, status: 404, message: "Nie znaleziono oferty." };
  if (quote.gross_gr == null) return { ok: false as const, status: 409, message: "Oferta nie ma jeszcze kwoty. Uzupełnij wycenę." };
  if (!followup && !["do_zatwierdzenia", "wyslana", "otwarta"].includes(quote.status)) return { ok: false as const, status: 409, message: "Tej oferty nie można już wysłać." };
  const { settings } = await loadPricing(service, organizationId);
  const link = quoteLink(quote.id);
  const now = new Date();
  const validUntil = quote.valid_until && quote.status !== "do_zatwierdzenia" ? quote.valid_until : new Date(now.getTime() + settings.validityDays * 86_400_000).toISOString();
  const { data: profile } = await service.from("business_profiles").select("business_name").eq("organization_id", organizationId).maybeSingle();
  const message = followup
    ? `Dzień dobry, przypominamy o ofercie ${quote.number} (${quote.service_name}). Szczegóły i akceptacja: ${link}\nChętnie odpowiemy na pytania.${profile?.business_name ? `\nPozdrawiamy, ${profile.business_name}` : ""}`
    : customerQuoteMessage({ ...quote, valid_until: validUntil }, profile?.business_name || "", link);
  let sentVia = "link";
  if (quote.inbox_case_id) {
    const { data: item, error: itemError } = await service.from("inbox_cases").select("id,channel,source_message_id,source_thread_id,source_account_id,received_at,reply_status,sender,subject")
      .eq("organization_id", organizationId).eq("id", quote.inbox_case_id).maybeSingle();
    // Bez rozmowy oferta byłaby zapisana jako wysłana linkiem, choć klient niczego nie dostał.
    if (isOutage(itemError)) return down;
    if (item) {
      // Właściciel może wysłać ofertę ponownie, a przypomnienie zawsze idzie po odpowiedzi. Automat wysyła tylko pierwszą.
      const result = await replyToCase(service, organizationId, actorUserId, item, message, { kind: automated && !followup ? "auto" : "again", record: !followup });
      if (!result.ok) return { ok: false as const, status: result.status, code: result.code, outcome: result.outcome, message: `Nie udało się wysłać oferty: ${result.message}`, link };
      sentVia = item.channel;
    }
  }
  const update = followup ? { followup_sent_at: now.toISOString() } : { sent_at: now.toISOString(), valid_until: validUntil, public_token_hash: hashQuoteToken(quoteLinkToken(quote.id)) };
  const saved = await saveQuoteSend(service, organizationId, quote.id, { ...update, updated_at: now.toISOString() });
  if (!saved && !followup) return { ok: false as const, status: 503, message: sentVia === "link" ? SHORT_BREAK : "Oferta wyszła do klienta, ale nie udało się tego zapisać. Wyślij ją jeszcze raz, żeby link na pewno działał.", link };
  await addQuoteEvent(service, organizationId, quote.id, followup ? "followup_sent" : "sent", { via: sentVia, automated }, actorUserId);
  return { ok: true as const, link, sentVia, message };
}

/** Bez tego zapisu link, który klient już dostał, nie działa. Próbujemy więc kilka razy. */
async function saveQuoteSend(service: SupabaseClient, organizationId: string, quoteId: string, update: Record<string, unknown>) {
  for (const wait of [0, 500, 2000]) {
    if (wait) await new Promise(resolve => setTimeout(resolve, wait));
    const { error } = await service.from("quotes").update(update).eq("organization_id", organizationId).eq("id", quoteId);
    // Klient mógł już otworzyć albo przyjąć ofertę, więc „wysłana” zostaje tylko ta, która czekała na zatwierdzenie.
    const status = error || !("sent_at" in update) ? { error } : await service.from("quotes").update({ status: "wyslana" }).eq("organization_id", organizationId).eq("id", quoteId).eq("status", "do_zatwierdzenia");
    if (!status.error) return true;
    console.error("Sent offer not recorded", { quoteId, code: status.error.code || "network" });
  }
  return false;
}

/** Marks offers linked to an inbox case as sent after the owner approved the drafted message there. */
export async function markCaseQuotesSent(service: SupabaseClient, organizationId: string, caseId: string, actorUserId: string) {
  const { data: quotes } = await service.from("quotes").select("id").eq("organization_id", organizationId).eq("inbox_case_id", caseId).eq("status", "do_zatwierdzenia");
  for (const quote of quotes || []) {
    const { settings } = await loadPricing(service, organizationId);
    const now = new Date();
    await service.from("quotes").update({ status: "wyslana", sent_at: now.toISOString(), valid_until: new Date(now.getTime() + settings.validityDays * 86_400_000).toISOString(), public_token_hash: hashQuoteToken(quoteLinkToken(quote.id)), updated_at: now.toISOString() })
      .eq("organization_id", organizationId).eq("id", quote.id).eq("status", "do_zatwierdzenia");
    await addQuoteEvent(service, organizationId, quote.id, "sent", { via: "inbox_reply" }, actorUserId);
  }
}

export async function createQuote(service: SupabaseClient, organizationId: string, fields: Partial<QuoteRow> & { status: QuoteStatus }, actorUserId: string | null) {
  const { data: number, error: numberError } = await service.rpc("next_quote_number", { target_organization_id: organizationId });
  if (numberError || typeof number !== "string") return null;
  const { data, error } = await service.from("quotes").insert({ organization_id: organizationId, number, created_by: actorUserId, ...fields }).select(QUOTE_COLUMNS).single<QuoteRow>();
  if (error || !data) return null;
  await addQuoteEvent(service, organizationId, data.id, "created", { status: data.status, channel: data.channel }, actorUserId);
  return data;
}

type AiQuoteHint = { isPriceInquiry: boolean; serviceId: string; params: Record<string, string>; question: string };
type InquiryCase = { id: string; channel: string; source_thread_id: string | null; sender: string; subject: string };
export type InquiryOutcome =
  | { kind: "ask"; reply: string; quoteId: string }
  | { kind: "priced"; reply: string; quoteId: string; number: string; autoSend: boolean }
  | { kind: "manual"; quoteId: string | null; reason: string };

const MONEY_IN_TEXT = /\d[\d\s.,]*\s*(zł|pln|złotych)/i;

/** What the inbox AI may see about the price list: services and parameters, never amounts. */
export async function priceInquiryContext(service: SupabaseClient, organizationId: string, item: InquiryCase) {
  const { services, settings } = await loadPricing(service, organizationId);
  if (!services.length) return null;
  const threadKey = `${item.channel}:${item.source_thread_id || item.sender}`.slice(0, 600);
  const { data: draft } = await service.from("quotes").select("id,service_id,params").eq("organization_id", organizationId).eq("thread_key", threadKey).eq("status", "szkic")
    .order("created_at", { ascending: false }).limit(1).maybeSingle();
  return { services, settings, threadKey, draft: draft as { id: string; service_id: string | null; params: Record<string, unknown> } | null };
}

/**
 * Turns the AI's extraction into a quote. The AI only names a service and the
 * parameters it read; every amount comes from calculateQuote() on the server.
 */
export async function handlePriceInquiry(service: SupabaseClient, organizationId: string, actorUserId: string, item: InquiryCase, hint: AiQuoteHint, context: NonNullable<Awaited<ReturnType<typeof priceInquiryContext>>>, summary: string, automaticMode: boolean): Promise<InquiryOutcome | null> {
  if (!hint.isPriceInquiry) return null;
  const { services, settings, threadKey, draft } = context;
  const matched = services.find(entry => entry.id === hint.serviceId) || services.find(entry => entry.id === draft?.service_id);
  const base = { channel: item.channel, inbox_case_id: item.id, thread_key: threadKey, customer_name: item.sender.slice(0, 200), customer_contact: item.sender.slice(0, 300), request_summary: summary.slice(0, 1200) };
  if (!matched) {
    const reason = "Zapytanie o wycenę usługi spoza cennika — przygotuj wycenę ręcznie.";
    if (draft) {
      // Szkic mógł w czasie pracy AI wycenić albo odrzucić właściciel. Jego decyzji nie nadpisujemy.
      const { data: updated } = await service.from("quotes").update({ ...base, status: "wymaga_recznej_wyceny", updated_at: new Date().toISOString() }).eq("organization_id", organizationId).eq("id", draft.id).eq("status", "szkic").select("id");
      if (updated?.length) await addQuoteEvent(service, organizationId, draft.id, "manual_required", {}, actorUserId);
      return { kind: "manual", quoteId: draft.id, reason };
    }
    const created = await createQuote(service, organizationId, { ...base, status: "wymaga_recznej_wyceny" }, actorUserId);
    return { kind: "manual", quoteId: created?.id || null, reason };
  }
  const allowedKeys = new Set(matched.parameters.map(param => param.key));
  const fromAi = Object.fromEntries(Object.entries(hint.params).filter(([key, value]) => allowedKeys.has(key) && String(value).trim()));
  const merged = { ...(draft?.service_id === matched.id ? draft.params : {}), ...fromAi };
  const result = calculateQuote(matched, merged, settings);
  if (!result.ok) {
    const askKeys = [...result.missing, ...Object.keys(result.errors)];
    const labels = matched.parameters.filter(param => askKeys.includes(param.key)).map(param => param.label.toLowerCase());
    const serverQuestion = `Dzień dobry, chętnie przygotujemy wycenę: ${matched.name}. Prosimy jeszcze o: ${labels.join(", ")}.`;
    const reply = hint.question && !MONEY_IN_TEXT.test(hint.question) ? hint.question : serverQuestion;
    const fields = { ...base, status: "szkic" as const, service_id: matched.id, service_name: matched.name, params: merged, missing_params: askKeys };
    let quoteId = draft?.id;
    if (quoteId) {
      const { data: updated } = await service.from("quotes").update({ ...fields, updated_at: new Date().toISOString() }).eq("organization_id", organizationId).eq("id", quoteId).eq("status", "szkic").select("id");
      if (!updated?.length) return null;
    } else quoteId = (await createQuote(service, organizationId, fields, actorUserId))?.id;
    if (!quoteId) return null;
    await addQuoteEvent(service, organizationId, quoteId, "params_requested", { missing: askKeys }, actorUserId);
    return { kind: "ask", reply, quoteId };
  }
  const autoSend = automaticMode && !settings.approvalRequired;
  const fields = { ...base, status: "do_zatwierdzenia" as const, service_id: matched.id, service_name: matched.name, ...pricedFields(result) };
  let quote: QuoteRow | null = null;
  if (draft) {
    const { data } = await service.from("quotes").update({ ...fields, updated_at: new Date().toISOString() }).eq("organization_id", organizationId).eq("id", draft.id).eq("status", "szkic").select(QUOTE_COLUMNS).maybeSingle<QuoteRow>();
    quote = data;
  } else quote = await createQuote(service, organizationId, fields, actorUserId);
  if (!quote) return null;
  await addQuoteEvent(service, organizationId, quote.id, "priced", { gross_gr: quote.gross_gr, auto: autoSend }, actorUserId);
  const { data: profile } = await service.from("business_profiles").select("business_name").eq("organization_id", organizationId).maybeSingle();
  const validUntil = new Date(Date.now() + settings.validityDays * 86_400_000).toISOString();
  return { kind: "priced", reply: customerQuoteMessage({ ...quote, valid_until: validUntil }, profile?.business_name || "", quoteLink(quote.id)), quoteId: quote.id, number: quote.number, autoSend };
}

/** Scheduler step: expire offers past validity and send one follow-up after the configured days. `limit`: ile przypomnień zmieści się w tym takcie. */
export async function runQuoteMaintenance(service: SupabaseClient, limit = 3) {
  const now = new Date().toISOString();
  const { data: expired } = await service.from("quotes").update({ status: "wygasla", updated_at: now }).in("status", ["wyslana", "otwarta"]).lt("valid_until", now).select("id,organization_id");
  for (const quote of expired || []) await addQuoteEvent(service, quote.organization_id, quote.id, "expired");
  let followups = 0;
  const { data: settings } = limit > 0 ? await service.from("quote_settings").select("organization_id,followup_days").not("followup_days", "is", null) : { data: [] };
  const days = new Map((settings || []).map(row => [row.organization_id as string, Number(row.followup_days)]));
  // Jedno zapytanie o oferty wszystkich firm naraz. Osobne dla każdej firmy zużyłyby limit zapytań, zanim cokolwiek by wyszło.
  const { data: waiting } = days.size ? await service.from("quotes").select("id,organization_id,sent_at").in("organization_id", [...days.keys()]).in("status", UNDECIDED)
    .is("followup_sent_at", null).is("responded_at", null).lt("sent_at", new Date(Date.now() - Math.min(...days.values()) * 86_400_000).toISOString()).not("inbox_case_id", "is", null)
    .order("sent_at", { ascending: true }).limit(500) : { data: [] };
  const due = (waiting || []).filter(quote => Date.parse(quote.sent_at) < Date.now() - (days.get(quote.organization_id) ?? Infinity) * 86_400_000);
  for (const quote of due.slice(0, limit)) {
    // Claim first so two scheduler ticks never send the same reminder twice. Klient mógł przed chwilą odpowiedzieć, wtedy przypomnienie nie ma sensu.
    const { data: claimed } = await service.from("quotes").update({ followup_sent_at: new Date().toISOString() }).eq("organization_id", quote.organization_id).eq("id", quote.id)
      .in("status", UNDECIDED).is("responded_at", null).is("followup_sent_at", null).select("id");
    if (!claimed?.length) continue;
    followups += 1;
    const result = await sendQuote(service, quote.organization_id, null, quote.id, { followup: true, automated: true });
    if (result.ok) continue;
    // Chwilowa przerwa i nic nie wyszło: przypomnienie wraca do kolejki. Po dobie rezygnujemy, żeby nie próbować co minutę bez końca.
    const again = "outcome" in result && result.outcome === "retryable" && Date.parse(quote.sent_at) > Date.now() - ((days.get(quote.organization_id) ?? 0) + 1) * 86_400_000;
    if (again) await service.from("quotes").update({ followup_sent_at: null }).eq("organization_id", quote.organization_id).eq("id", quote.id);
    else await addQuoteEvent(service, quote.organization_id, quote.id, "followup_failed", { message: result.message });
  }
  return { expired: expired?.length || 0, followups };
}

export { formatPln, describeTotal };
