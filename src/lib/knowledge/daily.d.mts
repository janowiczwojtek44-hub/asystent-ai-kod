import type { GapGroup } from "./gaps.mjs";
export const DAILY_COOKIE: string;
export function dailyMark(organizationId: string, day: string): string;
export type DailyQuestion = { ids: string[]; question: string; count: number; /** Ile osób dalej czeka na tę odpowiedź. */ waiting: number };
export function dailyQuestion(groups: GapGroup[], waitingCases?: Set<string>): DailyQuestion | null;
export function asQuestion(text: string): string;
export function askedText(count: number): string;
export function promiseText(waiting: number): string;
export function savedText(drafts: number): string;
