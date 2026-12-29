import type { moneyByChannel } from "./channels.mjs";
export type WeeklyReport = {
  organization_id: string; from: string; business?: string | null; trade?: string | null; actor: string | null; channel: string | null; to: string | null; has_hours?: boolean;
  replies?: { people: number; written: number; automated: number }; visits?: { online?: number; after_hours?: number; done?: number; revenue_gr?: number } | null;
  channels?: Parameters<typeof moneyByChannel>[0]; recovered?: { count: number; gr: number };
};
export function isReportTime(now: Date): boolean;
export function weeklyEmail(data: WeeklyReport, options?: { statsUrl?: string }): { subject: string; body: string } | null;
