export type TodayItem = {
  key: string;
  kind: "reconnect" | "missing_knowledge" | "approve_reply" | "owner_decision" | "urgent_case" | "post_failed" | "posts_pending" | "post_pending" | "quote_manual" | "quote_approve" | "quote_opened" | "quote_accepted"
    | "reply_failed" | "scheduled_failed" | "stale_cases" | "visit_pending" | "visit_cancelled" | "visit_moved" | "visit_new" | "visit_deposit" | "visits_remind" | "visits_arrival" | "visit_arrival" | "mail_check" | "mail_waiting";
  tone: "urgent" | "normal" | "info";
  title: string;
  detail: string;
  since: string | null;
  href: string;
  action: string;
  count?: number;
};
type Row = Record<string, unknown>;
export function isOpenCase(row: Row | null | undefined): boolean;
export function isActionableCase(row: Row | null | undefined): boolean;
export const ACTIONABLE_CASES_FILTER: string;
export function countWaitingMessages(rows?: Row[]): number;
export function waitingLabel(since: string | null | undefined, now?: Date): string;
export function buildTodayPlan(input?: {
  now?: Date; cases?: Row[]; waiting?: Row[]; scheduled?: Row[]; posts?: Row[]; quotes?: Row[]; integrations?: Row[]; visits?: Array<TodayItem & { rank: number }>; mail?: (TodayItem & { rank: number }) | null; weeklyGoogle?: boolean;
}): { items: TodayItem[]; openMessages: number };
