import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { hasSameOrigin } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const schema = z.object({ prefix: z.string().regex(/^[0-9A-F]{5}$/) });

/** Pośrednik do listy wyciekłych haseł: przeglądarka nie łączy się z obcym serwerem, a my nie widzimy ani hasła, ani jego skrótu. */
export async function POST(request: NextRequest) {
  if (!hasSameOrigin(request)) return NextResponse.json({ error: "Nieprawidłowe źródło żądania." }, { status: 403 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Nieprawidłowe zapytanie." }, { status: 400 });
  try {
    const list = await fetch(`https://api.pwnedpasswords.com/range/${parsed.data.prefix}`, { headers: { "Add-Padding": "true", "User-Agent": "AsystentAI/1.0" }, cache: "no-store", signal: AbortSignal.timeout(4000) });
    if (!list.ok) throw new Error("unavailable");
    return new Response(list.body, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
  } catch { return NextResponse.json({ error: "Lista jest chwilowo niedostępna." }, { status: 502 }); }
}
