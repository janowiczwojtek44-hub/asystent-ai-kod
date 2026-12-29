import "server-only";
import { reportSafeApplicationError } from "@/lib/observability/error-log";

/** Płatny klucz OpenRouter dla firm z planem i okresów próbnych. Limit wydatków ustawia się też na samym kluczu, w panelu OpenRouter. */
export const serverKey = () => process.env.OPENROUTER_API_KEY?.trim() || "";

const reported = new Map<string, number>();
/** Klucz serwera nie działa: widzi to administrator w „Błędach”, najwyżej raz na godzinę z jednego serwera. */
export function reportServerKey(problem: string, organizationId: string) {
  if ((reported.get(problem) || 0) > Date.now() - 60 * 60 * 1000) return;
  reported.set(problem, Date.now());
  console.error("Server AI key needs attention", { problem });
  reportSafeApplicationError({ organizationId, category: "ai", code: `ai_key_${problem}`, route: "ai/server-key", severity: "critical" });
}
