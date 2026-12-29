import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getInboxActor } from "@/lib/inbox/actor";
import { hasSameOrigin } from "@/lib/http";
import { emailOf, digitsOf, guessExclusionKind, normalizeExclusion } from "@/lib/inbox/exclusions.mjs";
import type { ConversationRow } from "@/lib/inbox/conversation.mjs";
import { conversationRows, mailFrom } from "@/lib/inbox/thread";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const createSchema = z.union([
  z.object({ value: z.string().trim().min(1).max(320), kind: z.enum(["email", "domain", "phone", "contact"]).optional(), label: z.string().trim().max(120).optional() }),
  z.object({ caseId: z.string().uuid(), label: z.string().trim().max(120).optional() }),
  z.object({ messengerId: z.string().regex(/^\d{5,40}$/), label: z.string().trim().max(120).optional() }),
]);

export async function GET() {
  const context = await getInboxActor();
  if (!context.ok) return NextResponse.json({ error: context.message }, { status: context.status });
  const { client: db, organizationId } = context.actor;
  const { data, error } = await db.from("inbox_exclusions").select("id,kind,value,label,created_at").eq("organization_id", organizationId).order("created_at", { ascending: false }).limit(500);
  if (error) return NextResponse.json({ error: "Nie udało się pobrać wyjątków." }, { status: 503 });
  return NextResponse.json({ exclusions: data || [] }, { headers: { "Cache-Control": "no-store" } });
}

/** Adds an exclusion — typed by the owner or taken from a conversation ("Nie ingeruj w tę rozmowę"). */
export async function POST(request: NextRequest) {
  if (!hasSameOrigin(request)) return NextResponse.json({ error: "Nieprawidłowe źródło żądania." }, { status: 403 });
  const context = await getInboxActor();
  if (!context.ok) return NextResponse.json({ error: context.message }, { status: context.status });
  const parsed = createSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Podaj adres e-mail, domenę, numer telefonu albo nazwę kontaktu." }, { status: 400 });
  const { client: db, organizationId, userId } = context.actor;
  let kind: string; let value: string | null; let label = parsed.data.label || "";
  let thread: ConversationRow | null = null;
  if ("caseId" in parsed.data) {
    const { data: item } = await db.from("inbox_cases").select("id,channel,sender,subject,source_thread_id,received_at").eq("organization_id", organizationId).eq("id", parsed.data.caseId).maybeSingle();
    if (!item) return NextResponse.json({ error: "Nie znaleziono rozmowy." }, { status: 404 });
    const email = emailOf(item.sender);
    kind = email ? "email" : item.channel === "whatsapp" ? "phone" : item.channel === "messenger" ? "messenger" : "contact";
    value = normalizeExclusion(kind, email || (kind === "phone" ? digitsOf(item.source_thread_id || item.sender) : item.sender));
    label ||= kind === "messenger" ? "Rozmowa z Messengera" : String(item.sender || "").replace(/\s*<[^>]*>\s*$/, "").slice(0, 120);
    thread = item as ConversationRow;
  } else if ("messengerId" in parsed.data) {
    kind = "messenger";
    value = normalizeExclusion(kind, parsed.data.messengerId);
    label ||= "Rozmowa z Messengera";
  } else {
    kind = parsed.data.kind || guessExclusionKind(parsed.data.value);
    value = normalizeExclusion(kind, parsed.data.value);
  }
  if (!value) return NextResponse.json({ error: kind === "phone" ? "Numer telefonu wygląda na niepełny." : kind === "email" ? "To nie wygląda na adres e-mail." : kind === "domain" ? "To nie wygląda na domenę (np. rodzina.pl)." : "Nie udało się rozpoznać wpisu." }, { status: 400 });
  const { error } = await db.from("inbox_exclusions").upsert({ organization_id: organizationId, kind, value, label, created_by: userId }, { onConflict: "organization_id,kind,value", ignoreDuplicates: true });
  if (error) return NextResponse.json({ error: "Nie udało się zapisać wyjątku." }, { status: 503 });
  if (kind === "messenger" && !thread) {
    // Dotychczasowe wiadomości od tej osoby z Messengera: AI wstrzymane, sprawy zamknięte. Nic nie usuwamy.
    await db.from("inbox_cases").update({ ai_paused: true, status: "resolved", reply_draft: null, ai_draft: null, reply_status: "none", updated_at: new Date().toISOString() })
      .eq("organization_id", organizationId).eq("channel", "messenger").eq("sender", value).neq("reply_status", "sent");
  }
  if (thread) {
    // Dotychczasowe wiadomości od tej osoby: AI wstrzymane, sprawy zamknięte. Nic nie usuwamy.
    const rows = kind === "email" ? await mailFrom<ConversationRow>(db, organizationId, value, "id,channel,sender") : await conversationRows<ConversationRow>(db, organizationId, thread, "id,channel,sender,subject,source_thread_id,received_at");
    await db.from("inbox_cases").update({ ai_paused: true, status: "resolved", reply_draft: null, ai_draft: null, reply_status: "none", updated_at: new Date().toISOString() })
      .eq("organization_id", organizationId).neq("reply_status", "sent").in("id", [...new Set([thread.id, ...rows.map(row => row.id)])]);
  }
  return NextResponse.json({ saved: true, kind, value });
}

export async function DELETE(request: NextRequest) {
  if (!hasSameOrigin(request)) return NextResponse.json({ error: "Nieprawidłowe źródło żądania." }, { status: 403 });
  const context = await getInboxActor();
  if (!context.ok) return NextResponse.json({ error: context.message }, { status: context.status });
  const id = z.string().uuid().safeParse(request.nextUrl.searchParams.get("id"));
  if (!id.success) return NextResponse.json({ error: "Nieprawidłowy wyjątek." }, { status: 400 });
  const { client: db, organizationId } = context.actor;
  const { error } = await db.from("inbox_exclusions").delete().eq("organization_id", organizationId).eq("id", id.data);
  if (error) return NextResponse.json({ error: "Nie udało się usunąć wyjątku." }, { status: 503 });
  return NextResponse.json({ removed: true });
}
