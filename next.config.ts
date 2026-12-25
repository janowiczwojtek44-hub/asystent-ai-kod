import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV !== "production";
const origin = (value: string | undefined) => { try { return new URL(value || "").origin; } catch { return ""; } };
const appOrigin = origin(process.env.NEXT_PUBLIC_APP_URL) || "https://asystent-ai-app.asystent-ai.workers.dev";

/**
 * Nagłówki bezpieczeństwa dla każdej odpowiedzi.
 * Next.js wstrzykuje skrypty inline (hydracja, motyw), więc script-src zostawia 'unsafe-inline';
 * resztę zawężamy: brak osadzania w ramkach, brak wtyczek, połączenia tylko do siebie i do własnej bazy
 * (nie do dowolnego projektu Supabase, bo taki może założyć każdy).
 */
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' data: blob: https:${isDev ? " http://localhost:* http://127.0.0.1:*" : ""}`,
  "font-src 'self' data:",
  `connect-src 'self' ${origin(process.env.NEXT_PUBLIC_SUPABASE_URL) || "https://*.supabase.co"}${isDev ? " ws: http://localhost:* http://127.0.0.1:*" : ""}`,
  "frame-src 'self'",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  ...(isDev ? [] : ["upgrade-insecure-requests"]),
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: csp },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  /** Wejście bez szyfrowania: ten nagłówek mówi, czy ktoś przyszedł przez http, czy przez https. */
  async redirects() {
    if (!appOrigin.startsWith("https://")) return [];
    return [{ source: "/:path*", has: [{ type: "header", key: "cf-visitor", value: '.*"scheme":"http".*' }], destination: `${appOrigin}/:path*`, permanent: true }];
  },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // Linki do oferty i do wizyty zawierają token: nie przekazuj ich dalej i nie indeksuj.
      { source: "/oferta/:path*", headers: [{ key: "Referrer-Policy", value: "no-referrer" }, { key: "X-Robots-Tag", value: "noindex, nofollow" }] },
      { source: "/wizyta/:path*", headers: [{ key: "Referrer-Policy", value: "no-referrer" }, { key: "X-Robots-Tag", value: "noindex, nofollow" }] },
      { source: "/api/:path*", headers: [{ key: "X-Robots-Tag", value: "noindex" }] },
    ];
  },
};

export default nextConfig;
