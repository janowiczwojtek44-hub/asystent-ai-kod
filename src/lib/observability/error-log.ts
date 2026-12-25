import "server-only";
import { createServiceClient } from "@/lib/supabase/service";

type ErrorCategory = "application" | "auth" | "database" | "ai" | "integration" | "storage";
type ErrorSeverity = "warning" | "error" | "critical";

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
    const route = input.route.replace(/\?.*$/, "").replace(/[?#]/g, "").slice(0, 160);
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
