import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { hasSameOrigin } from "@/lib/http";

export const dynamic = "force-dynamic";

const ERRORS: Record<string, { status: number; error: string }> = {
  trial_used: { status: 409, error: "Okres próbny został już wykorzystany na tym koncie lub w tej firmie." },
  has_plan: { status: 409, error: "Masz już aktywny plan — okres próbny nie jest potrzebny." },
  not_owner: { status: 403, error: "Okres próbny może uruchomić właściciel firmy." },
  trial_unavailable: { status: 409, error: "Okres próbny nie jest dostępny dla tego konta. Wybierz plan albo napisz do nas." },
};

async function signedInClient() {
  const supabase = await createClient();
  if (!supabase) return { error: NextResponse.json({ error: "Supabase nie jest skonfigurowany." }, { status: 503 }) };
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: NextResponse.json({ error: "Zaloguj się." }, { status: 401 }) };
  return { supabase };
}

export async function GET() {
  const client = await signedInClient();
  if (client.error) return client.error;
  const { data, error } = await client.supabase.rpc("get_free_trial_status");
  if (error) return NextResponse.json({ error: "Nie udało się sprawdzić okresu próbnego." }, { status: 503 });
  return NextResponse.json(data, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: NextRequest) {
  if (!hasSameOrigin(request)) return NextResponse.json({ error: "Nieprawidłowe źródło żądania." }, { status: 403 });
  const client = await signedInClient();
  if (client.error) return client.error;
  const { data, error } = await client.supabase.rpc("start_free_trial");
  if (error) {
    const known = ERRORS[error.message];
    if (known) return NextResponse.json({ error: known.error, code: error.message }, { status: known.status });
    console.error("Free trial start failed", { code: error.code });
    return NextResponse.json({ error: "Nie udało się uruchomić okresu próbnego. Spróbuj ponownie." }, { status: 503 });
  }
  return NextResponse.json({ endsAt: data }, { status: 201, headers: { "Cache-Control": "no-store" } });
}
