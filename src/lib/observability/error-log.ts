import "server-only";
import { after } from "next/server";
import { createServiceClient } from "@/lib/supabase/service";

type ErrorCategory = "application" | "auth" | "database" | "ai" | "integration" | "storage";
type ErrorSeverity = "warning" | "error" | "critical";

/** Jak recordSafeApplicationError, ale nie każe czekać odpowiedzi. Serwer kończy zapis, nawet gdy odpowiedź już wyszła. */
export function reportSafeApplicationError(input: Parameters<typeof recordSafeApplicationError>[0]) {
  const saved = recordSafeApplicationError(input);
  try { after(saved); } catch { /* Poza zapytaniem (np. w testach) nie ma na co czekać. */ }
}

/** Store only controlled tags. Never pass exception text, prompts, headers, tokens or stack traces. */
export async function recordSafeApplicationError(input: {
  organizationId?: string | null;
  category: ErrorCategory;
  code: string;
  route: string;
  severity?: ErrorSeverity;
}) {
  try {
    const service = createServiceClient();
    if (!service) return;
    const code = input.code.toLowerCase().replace(/[^a-z0-9_.-]/g, "_").slice(0, 80) || "unknown";
    // Baza przyjmuje tylko adres od ukośnika i bez innych znaków. Zły wpis odrzuca, a z nim przepadłby cały alarm.
    const route = `/${input.route.replace(/[?#].*$/, "").replace(/^\/+/, "").replace(/[^A-Za-z0-9_./:-]/g, "-").slice(0, 159) || "unknown"}`;
    const { error } = await service.rpc("record_application_error", {
      target_organization_id: input.organizationId || null,
      error_severity: input.severity || "error",
      error_category: input.category,
      error_code: code,
      request_route: route,
    });
    if (error) console.error("Safe application error logging failed", { code: error.code });
  } catch {
    console.error("Safe application error logging failed");
  }
}
