export type Post = { id: string; body: string; platform: string; status: string; created_at: string; scheduled_at: string | null };
export type Version = { id: string; body: string; platform: string; source: string; instruction: string | null; created_at: string };

/** Stan posta: słowo na podglądzie i kolor. Bursztyn czeka na właściciela, niebieski jest gotowy, czerwony się nie udał. */
export const STATUSES: Record<string, { label: string; tone: string }> = {
  draft: { label: "Szkic", tone: "idle" }, pending_approval: { label: "Do zatwierdzenia", tone: "wait" }, approved: { label: "Zatwierdzony", tone: "ready" },
  scheduled: { label: "Zaplanowany", tone: "planned" }, publishing: { label: "Publikuje się", tone: "planned" }, published: { label: "Opublikowany", tone: "ok" },
  rejected: { label: "Odrzucony", tone: "idle" }, failed: { label: "Nie udało się opublikować", tone: "error" },
};
export const statusOf = (status: string) => STATUSES[status] || { label: status, tone: "idle" };

/** Kolejność na liście: najpierw to, co czeka na decyzję. */
export const POST_GROUPS: Array<{ title: string; statuses: string[] }> = [
  { title: "Czekają na Twoją decyzję", statuses: ["pending_approval", "failed"] },
  { title: "Zaplanowane", statuses: ["scheduled", "publishing"] },
  { title: "Szkice i gotowe", statuses: ["draft", "approved"] },
  { title: "Opublikowane", statuses: ["published"] },
];
