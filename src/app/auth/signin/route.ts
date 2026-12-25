import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { hasSameOrigin } from "@/lib/http";

export async function POST(request: NextRequest) {
  if (!hasSameOrigin(request)) return NextResponse.json({ error: "Nieprawidłowe źródło żądania." }, { status: 403 });
  const supabase = await createClient();
  if (!supabase) return NextResponse.redirect(new URL("/", request.url), 303);
  const form = await request.formData().catch(() => new FormData());
  const { error } = await supabase.auth.signInWithPassword({ email: String(form.get("email") || ""), password: String(form.get("password") || "") });
  return NextResponse.redirect(new URL(error ? "/?auth=error" : "/", request.url), 303);
}
