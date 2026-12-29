import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { ACTIVE_ORGANIZATION_COOKIE } from "@/lib/supabase/organization";
import { hasSameOrigin } from "@/lib/http";
export async function POST(request: NextRequest) {
  if (!hasSameOrigin(request)) return NextResponse.json({ error: "Nieprawidłowe źródło żądania." }, { status: 403 });
  const supabase = await createClient();
  if (supabase) {
    const { error } = await supabase.auth.signOut({ scope: "local" });
    if (error) {
      const response = NextResponse.redirect(new URL("/?auth=signout-error", request.url), 303);
      response.cookies.set(ACTIVE_ORGANIZATION_COOKIE, "", { path: "/", maxAge: 0 });
      return response;
    }
  }
  const response = NextResponse.redirect(new URL("/", request.url), 303);
  response.cookies.set(ACTIVE_ORGANIZATION_COOKIE, "", { path: "/", maxAge: 0 });
  return response;
}
