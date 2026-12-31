import { NextResponse, type NextRequest } from "next/server";
import { callbackPath } from "@/lib/auth/callback-path.mjs";
import { createClient } from "@/lib/supabase/server";
export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get("code");
  const type = request.nextUrl.searchParams.get("type");
  const errorCode = request.nextUrl.searchParams.get("error_code");
  const authError = request.nextUrl.searchParams.get("error");
  if (errorCode === "otp_expired" || authError === "access_denied") return NextResponse.redirect(new URL("/?auth=expired", request.url));
  const supabase = await createClient();
  if (code && supabase) {
    const { data, error } = await supabase.auth.exchangeCodeForSession(code);
    const redirectType = (data as { redirectType?: string | null }).redirectType;
    return NextResponse.redirect(new URL(callbackPath({ signedIn: !error && Boolean(data.session), type, redirectType, errorCode: error?.code }), request.url));
  }
  return NextResponse.redirect(new URL("/?auth=error", request.url));
}
