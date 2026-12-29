"use client";
import { BRAND } from "@/lib/brand.mjs";

/** Gdy zawiedzie sam szkielet strony. Style aplikacji mogą być wtedy niedostępne, dlatego wygląd jest na miejscu. */
export default function GlobalError() {
  return <html lang="pl"><head><title>{BRAND}</title><meta name="viewport" content="width=device-width, initial-scale=1" /></head>
    <body style={{ display: "grid", placeContent: "center", gap: 14, minHeight: "100dvh", margin: 0, padding: 24, color: "#ededef", background: "#0c0c0e", font: "16px/1.6 system-ui, sans-serif" }}>
      <h1 style={{ maxWidth: 420, margin: 0, fontSize: 26, lineHeight: 1.2 }}>{BRAND} na chwilę przestał odpowiadać</h1>
      <p style={{ maxWidth: 420, margin: 0, color: "#a9a9b0" }}>Twoje dane są bezpieczne. Odśwież stronę za minutę.</p>
      <a href="" style={{ justifySelf: "start", padding: "11px 20px", borderRadius: 10, color: "#111113", background: "#f2f2f3", fontWeight: 600, textDecoration: "none" }}>Odśwież stronę</a>
    </body></html>;
}
