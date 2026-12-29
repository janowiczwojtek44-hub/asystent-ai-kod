import { NextResponse, type NextRequest } from "next/server";
import { loginAddress, needsAccount } from "@/lib/auth/next-path.mjs";

/**
 * Kto wchodzi na ekran aplikacji bez śladu sesji, trafia od razu do logowania, a po nim wraca tam, dokąd szedł.
 * Bez pytania bazy: to, czy sesja jest ważna i czyja, sprawdza dopiero strona. Plik musi leżeć w `src`, obok `app`.
 */
export function middleware(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  if (!needsAccount(pathname) || request.cookies.getAll().some(({ name }) => /^sb-.+-auth-token(\.\d+)?$/.test(name))) return NextResponse.next();
  return NextResponse.redirect(new URL(loginAddress(pathname, search), request.url));
}

export const config = {
  matcher: ["/admin/:path*", "/calendar/:path*", "/clients/:path*", "/company/:path*", "/content/:path*", "/inbox/:path*", "/integrations/:path*", "/knowledge/:path*", "/onboarding/:path*", "/plakat/:path*", "/plans/:path*", "/pomoc/:path*", "/quotes/:path*", "/settings/:path*", "/social/:path*", "/statistics/:path*", "/style/:path*", "/workspace/:path*"],
};
