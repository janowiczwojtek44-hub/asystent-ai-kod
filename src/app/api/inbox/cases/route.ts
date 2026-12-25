import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getInboxActor } from "@/lib/inbox/actor";
import { hasSameOrigin } from "@/lib/http";
import { INBOX_CHANNELS } from "@/lib/inbox/channels";
import type { ConversationRow } from "@/lib/inbox/conversation.mjs";
import { conversationRows } from "@/lib/inbox/thread";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** Jedna wiadomość (`id`) albo cała rozmowa naraz (`ids`). */
const MAX_PATCH = 100;
const patchSchema = z.object({
  id: z.string().uuid().optional(),
  ids: z.array(z.string().uuid()).min(1).max(MAX_PATCH).optional(),
  status: z.enum(["new","in_progress","waiting_customer","waiting_payment","owner_decision","resolved"]).optional(),
  priority: z.number().int().min(0).max(100).optional(),
  category_keys: z.array(z.string().regex(/^[a-z0-9][a-z0-9_-]{0,59}$/)).max(20).optional(),
  ai_paused: z.boolean().optional(),
}).refine(value => Boolean(value.id) !== Boolean(value.ids) && [value.status, value.priority, value.category_keys, value.ai_paused].some(item => item !== undefined));

const CASE_COLUMNS = "id,channel,source_message_id,source_thread_id,source_account_id,sender,received_at,subject,message_body,category_keys,summary,important_reason,suggested_action,status,priority,ai_paused,reply_draft,reply_status,last_error_code,updated_at,last_analyzed_at,needs_ai_reply,ai_retry_at";

/** Otwarte wiadomości i osobno ostatnie załatwione: stos starych spraw nie może wypchnąć z listy dzisiejszych pytań. */
const OPEN_LIMIT = 200, DONE_LIMIT = 80, DONE_MAX = 400, CHANGED_LIMIT = 200;
/** Zapas na zmiany zapisywane w chwili odczytu. Drugi raz pobrany wiersz niczego nie psuje, pominięty by zniknął. */
const OVERLAP_MS = 15 * 1000;

/**
 * Wiadomości skrzynki, od najnowszej. `since`: tylko te, które zmieniły się od tej chwili (lekkie odświeżanie).
 * `thread`: cała rozmowa, do której należy wiadomość. `done`: ile załatwionych pokazać. `include`: wiadomość z linku.
 */
export async function GET(request: NextRequest) {
  const context = await getInboxActor();
  if (!context.ok) return NextResponse.json({ error: context.message }, { status: context.status });
  const { client: db, organizationId } = context.actor;
  const rawChannels = request.nextUrl.searchParams.get("channels");
  const channelValues = rawChannels?.split(",").filter(Boolean) || [];
  const channels = z.array(z.enum(INBOX_CHANNELS)).max(INBOX_CHANNELS.length).safeParse(channelValues);
  if (rawChannels && (!channels.success || channels.data.length !== channelValues.length)) return NextResponse.json({ error: "Nieprawidłowy filtr kanałów." }, { status: 400 });
  const params = request.nextUrl.searchParams, at = new Date(Date.now() - OVERLAP_MS).toISOString();
  const send = (cases: unknown[], more = false) => NextResponse.json({ cases, at, more }, { headers: { "Cache-Control": "no-store" } });
  const rows = () => { const query = db.from("inbox_cases").select(CASE_COLUMNS).eq("organization_id", organizationId); return rawChannels ? query.in("channel", channels.data || []) : query; };
  const unavailable = () => NextResponse.json({ error: "Nie udało się pobrać wiadomości. Spróbuj ponownie za chwilę." }, { status: 503 });

  const thread = z.string().uuid().safeParse(params.get("thread"));
  if (thread.success) {
    const { data: item, error } = await rows().eq("id", thread.data).maybeSingle();
    if (error) return unavailable();
    return send(item ? [item, ...await conversationRows<ConversationRow>(db, organizationId, item as unknown as ConversationRow, CASE_COLUMNS)] : []);
  }
  const since = z.string().datetime({ offset: true }).safeParse(params.get("since"));
  if (since.success) {
    const { data, error } = await rows().gt("updated_at", since.data).order("updated_at", { ascending: false }).limit(CHANGED_LIMIT);
    return error ? unavailable() : send(data || [], (data || []).length === CHANGED_LIMIT);
  }
  const done = Math.min(DONE_MAX, Math.max(DONE_LIMIT, Number(params.get("done")) || DONE_LIMIT));
  const [open, closed] = await Promise.all([
    rows().neq("status", "resolved").order("received_at", { ascending: false, nullsFirst: false }).limit(OPEN_LIMIT),
    rows().eq("status", "resolved").order("received_at", { ascending: false, nullsFirst: false }).limit(done),
  ]);
  if (open.error || closed.error) return unavailable();
  let cases = [...(open.data || []), ...(closed.data || [])];
  // Link z ekranu Start (/inbox?case=…): starsza wiadomość też musi się otworzyć, więc dociągamy ją po id (w tej samej firmie).
  const include = z.string().uuid().safeParse(params.get("include"));
  if (include.success && !cases.some(item => item.id === include.data)) {
    let linked = db.from("inbox_cases").select(CASE_COLUMNS).eq("organization_id", organizationId).eq("id", include.data);
    if (rawChannels) linked = linked.in("channel", channels.data || []);
    const { data: row } = await linked.maybeSingle();
    if (row) cases = [...cases, row];
  }
  return send(cases, (closed.data || []).length === done && done < DONE_MAX);
}

const PATCH_COLUMNS = "id,channel,sender,subject,source_thread_id,received_at,status,priority,category_keys,ai_paused";
type PatchRow = ConversationRow & { priority: number; category_keys: string[]; ai_paused: boolean };

export async function PATCH(request: NextRequest) {
  if (!hasSameOrigin(request)) return NextResponse.json({ error: "Nieprawidłowe źródło żądania." }, { status: 403 });
  const context = await getInboxActor();
  if (!context.ok) return NextResponse.json({ error: context.message }, { status: context.status });
  const parsed = patchSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Nieprawidłowa zmiana sprawy." }, { status: 400 });
  const { client: db, organizationId, userId } = context.actor;
  const { id, ids, ...changes } = parsed.data, wanted = [...new Set(ids || [id as string])];
  const { data: found, error: readError } = await db.from("inbox_cases").select(PATCH_COLUMNS).eq("organization_id", organizationId).in("id", wanted);
  if (readError || !found?.length) return NextResponse.json({ error: "Nie znaleziono wiadomości." }, { status: 404 });
  let rows = found as PatchRow[];
  if (changes.ai_paused !== undefined && rows.length === 1) {
    // Wstrzymanie AI dotyczy całej rozmowy, a nie jednej wiadomości.
    rows = [...rows, ...await conversationRows<PatchRow>(db, organizationId, rows[0], PATCH_COLUMNS)].slice(0, MAX_PATCH);
  }
  const update: Record<string, unknown> = { ...changes, updated_at: new Date().toISOString() };
  // Reklamie i rozmowie bez AI szkic nie jest już potrzebny.
  if (changes.ai_paused === true || (changes.category_keys?.length && changes.category_keys.every(key => key === "spam"))) update.needs_ai_reply = false;
  const { error } = await db.from("inbox_cases").update(update).eq("organization_id", organizationId).in("id", rows.map(row => row.id));
  if (error) return NextResponse.json({ error: "Nie udało się zapisać zmiany. Spróbuj ponownie." }, { status: 503 });
  const events = rows.flatMap(row => {
    const list: Array<{ event_type: string; before: unknown; after: unknown }> = [];
    if (changes.status !== undefined && changes.status !== row.status) list.push({ event_type: "status_changed", before: row.status, after: changes.status });
    if (changes.priority !== undefined && changes.priority !== row.priority) list.push({ event_type: "priority_changed", before: row.priority, after: changes.priority });
    if (changes.category_keys !== undefined && JSON.stringify(changes.category_keys) !== JSON.stringify(row.category_keys)) list.push({ event_type: "category_changed", before: row.category_keys, after: changes.category_keys });
    if (changes.ai_paused !== undefined && changes.ai_paused !== row.ai_paused) list.push({ event_type: "handoff", before: row.ai_paused, after: changes.ai_paused });
    return list.map(event => ({ organization_id: organizationId, case_id: row.id, actor_user_id: userId, event_type: event.event_type, details: { before: event.before, after: event.after } }));
  });
  if (events.length) await db.from("inbox_case_history").insert(events);
  return NextResponse.json({ saved: true, ids: rows.map(row => row.id) });
}
