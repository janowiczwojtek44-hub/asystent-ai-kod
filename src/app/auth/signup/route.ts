import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { hasSameOrigin } from "@/lib/http";

export async function POST(request: NextRequest) {
  if (!hasSameOrigin(request)) return NextResponse.json({ error: "Nieprawidłowe źródło żądania." }, { status: 403 });
  const supabase = await createClient();
  if (!supabase) return NextResponse.redirect(new URL("/", request.url), 303);
  const form = await request.formData().catch(() => new FormData());
  const email = String(form.get("email") || "");
  const password = String(form.get("password") || "");
  if (!email || password.length < 8) return NextResponse.redirect(new URL("/?auth=invalid", request.url), 303);
  const { error } = await supabase.auth.signUp({ email, password, options: { emailRedirectTo: new URL("/auth/callback", request.url).toString() } });
  return NextResponse.redirect(new URL(error ? "/?auth=error" : "/?auth=check-email", request.url), 303);
}
