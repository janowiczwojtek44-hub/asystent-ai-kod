import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSystemAdminActor } from "@/lib/admin/system-admin";
import { hasSameOrigin } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const schema = z.object({ organizationId: z.string().uuid(), userId: z.string().uuid().nullable().optional(), packageId: z.string().uuid(), amount: z.number().min(0).max(10000000), currency: z.string().regex(/^[A-Z]{3}$/), reference: z.string().trim().max(200).default(""), startsAt: z.string().datetime({ offset: true }), endsAt: z.string().datetime({ offset: true }).nullable() });

export async function POST(request: NextRequest) {
  if (!hasSameOrigin(request)) return NextResponse.json({ error: "Nieprawidłowe źródło żądania." }, { status: 403 });
  const actor = await getSystemAdminActor();
  if (actor.status !== "authorized") { const status = actor.status === "unauthenticated" ? 401 : actor.status === "forbidden" ? 403 : 503; return NextResponse.json({ error: status === 401 ? "Zaloguj się." : status === 403 ? "Brak uprawnień administratora systemu." : "Panel administracyjny jest niedostępny." }, { status }); }
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Sprawdź płatność, organizację, pakiet i okres." }, { status: 400 });
  const p = parsed.data;
  if (p.endsAt && Date.parse(p.endsAt) <= Date.parse(p.startsAt)) return NextResponse.json({ error: "Data końca musi być późniejsza od początku pakietu." }, { status: 400 });
  const { data, error } = await actor.service.rpc("record_system_admin_payment", { actor_user_id: actor.user.id, target_organization_id: p.organizationId, target_user_id: p.userId || null, target_package_id: p.packageId, payment_amount: p.amount, payment_currency: p.currency, payment_reference: p.reference, payment_starts_at: p.startsAt, payment_ends_at: p.endsAt });
  if (error) { console.error("System admin payment record failed", { code: error.code }); return NextResponse.json({ error: "Nie udało się potwierdzić płatności lub nadać pakietu." }, { status: error.code === "42501" ? 403 : 409 }); }
  return NextResponse.json({ paymentId: data });
}
