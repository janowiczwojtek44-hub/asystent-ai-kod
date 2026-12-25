import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getInboxActor } from "@/lib/inbox/actor";
import { hasSameOrigin } from "@/lib/http";
import { INBOX_CHANNELS, INBOX_MODES } from "@/lib/inbox/channels";
import { DEFAULT_INBOX_CATEGORIES, categoryAutoReply } from "@/lib/inbox/categories.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const settingSchema = z.object({
  kind: z.literal("channel").optional(),
  channel: z.enum(INBOX_CHANNELS),
  mode: z.enum(INBOX_MODES),
  tone: z.string().trim().min(1).max(80).optional(),
  languages: z.array(z.string().regex(/^[a-z]{2}(-[A-Z]{2})?$/)).min(1).max(10).optional(),
  forbidden_topics: z.array(z.string().trim().min(1).max(120)).max(40).optional(),
});
const categorySchema = z.object({
  kind: z.literal("category"),
  category_key: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,59}$/).optional(),
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().max(1000).default(""),
  priority: z.number().int().min(0).max(100).default(50),
  color: z.string().regex(/^#[0-9A-Fa-f]{6}$/).default("#3E63DD"),
  notify_owner: z.boolean().default(false),
  allow_auto_reply: z.boolean().default(true),
});
const NEVER_AUTO = new Set(["complaint", "booking_deposit", "unknown_answer", "spam"]);

function slug(name: string) {
  return name.normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/ł/g, "l").replace(/Ł/g, "l").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 60);
}

export async function GET() {
  const context = await getInboxActor();
  if (!context.ok) return NextResponse.json({ error: context.message }, { status: context.status });
  const { client: db, organizationId } = context.actor;
  const [settings, categories] = await Promise.all([
    db.from("inbox_channel_settings").select("channel,mode,tone,languages,forbidden_topics").eq("organization_id", organizationId),
    db.from("inbox_categories").select("category_key,name,description,priority,color,notify_owner,allow_auto_reply,is_system").eq("organization_id", organizationId).order("priority", { ascending: false }),
  ]);
  if (settings.error || categories.error) return NextResponse.json({ error: "Nie można odczytać ustawień skrzynki. Sprawdź, czy migracje 0047–0062 są zastosowane." }, { status: 503 });
  return NextResponse.json({ settings: settings.data || [], categories: categories.data || [] }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: NextRequest) {
  if (!hasSameOrigin(request)) return NextResponse.json({ error: "Nieprawidłowe źródło żądania." }, { status: 403 });
  const context = await getInboxActor();
  if (!context.ok) return NextResponse.json({ error: context.message }, { status: context.status });
  const input = await request.json().catch(() => null) as { kind?: string } | null;
  const { client: db, organizationId, userId } = context.actor;

  if (input?.kind === "seed_categories") {
    const rows = DEFAULT_INBOX_CATEGORIES.map(item => ({ organization_id: organizationId, category_key: item.key, name: item.name, description: item.description,
      priority: item.priority, color: item.color, notify_owner: item.notify, allow_auto_reply: !NEVER_AUTO.has(item.key) && !item.notify, created_by: userId }));
    const { error } = await db.from("inbox_categories").upsert(rows, { onConflict: "organization_id,category_key", ignoreDuplicates: true });
    if (error) return NextResponse.json({ error: "Nie udało się utworzyć kategorii startowych." }, { status: 503 });
    return NextResponse.json({ saved: true });
  }

  if (input?.kind === "category") {
    const category = categorySchema.safeParse(input);
    if (!category.success) return NextResponse.json({ error: "Sprawdź nazwę i ustawienia kategorii." }, { status: 400 });
    const { kind: _kind, category_key: updateKey, ...values } = category.data;
    void _kind;
    const safeValues = { ...values, allow_auto_reply: categoryAutoReply(values.notify_owner, values.allow_auto_reply) && !NEVER_AUTO.has(updateKey || "") };
    if (updateKey) {
      const { data: updated, error } = await db.from("inbox_categories").update(safeValues)
        .eq("organization_id", organizationId).eq("category_key", updateKey).select("category_key").maybeSingle();
      if (error || !updated) return NextResponse.json({ error: "Nie udało się zapisać kategorii." }, { status: error ? 503 : 404 });
      return NextResponse.json({ saved: true, category_key: updated.category_key });
    }
    const key = slug(values.name);
    if (!key) return NextResponse.json({ error: "Nazwa kategorii musi zawierać litery lub cyfry." }, { status: 400 });
    const result = await db.from("inbox_categories").insert({ organization_id: organizationId, category_key: key, ...safeValues, created_by: userId });
    if (result.error) return NextResponse.json({ error: result.error.code === "23505" ? "Kategoria o tej nazwie już istnieje." : "Nie udało się dodać kategorii." }, { status: result.error.code === "23505" ? 409 : 503 });
    return NextResponse.json({ saved: true, category_key: key });
  }

  const setting = settingSchema.safeParse(input);
  if (!setting.success) return NextResponse.json({ error: "Sprawdź ustawienia kanału." }, { status: 400 });
  const { kind: _settingKind, ...values } = setting.data;
  void _settingKind;
  const result = await db.from("inbox_channel_settings").upsert({
    ...values, organization_id: organizationId, updated_by: userId, updated_at: new Date().toISOString(),
  }, { onConflict: "organization_id,channel" });
  if (result.error) return NextResponse.json({ error: result.error.code === "23514" ? "Baza danych nie zna jeszcze tego trybu — zastosuj migrację 0062." : "Nie udało się zapisać ustawień kanału." }, { status: 503 });
  return NextResponse.json({ saved: true });
}

export async function DELETE(request: NextRequest) {
  if (!hasSameOrigin(request)) return NextResponse.json({ error: "Nieprawidłowe źródło żądania." }, { status: 403 });
  const context = await getInboxActor();
  if (!context.ok) return NextResponse.json({ error: context.message }, { status: context.status });
  const key = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,59}$/).safeParse(request.nextUrl.searchParams.get("category"));
  if (!key.success) return NextResponse.json({ error: "Nieprawidłowa kategoria." }, { status: 400 });
  const { client: db, organizationId } = context.actor;
  const { data, error } = await db.from("inbox_categories").delete().eq("organization_id", organizationId).eq("category_key", key.data).eq("is_system", false).select("category_key").maybeSingle();
  if (error || !data) return NextResponse.json({ error: error ? "Nie udało się usunąć kategorii (zastosuj migrację 0062)." : "Nie znaleziono kategorii." }, { status: error ? 503 : 404 });
  return NextResponse.json({ deleted: true });
}
