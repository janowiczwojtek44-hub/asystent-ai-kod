export type EndingTrial = { assignment_id: string; organization_id: string; ends_at: string; business: string | null; actor: string | null; channel: string | null; to: string | null; written: number };
export function isReminderTime(now: Date): boolean;
export function trialEndingEmail(trial: EndingTrial, options?: { waiting?: number; plansUrl?: string }): { subject: string; body: string };
