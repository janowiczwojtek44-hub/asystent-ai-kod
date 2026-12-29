import type { TrialLock } from "./budget.mjs";
/** Odpowiedź get_ai_allowance: bez kwot, więc może trafić na ekran. */
export type AllowanceView =
  | { source: "manual" }
  | { source: "none"; ended?: "trial" | "plan"; endedAt?: string; collectUntil?: string | null; written?: number }
  | { source: "platform" | "trial"; plan: string; limit: number; used: number; percent: number; out: boolean; own: boolean; locked?: TrialLock; resetsAt: string | null; startsAt: string; endsAt: string | null };
type View = AllowanceView | null | undefined;
export const TRIAL_DAYS: number;
export const TRIAL_ANSWERS: number;
export const TRIAL_START_ANSWERS: number;
export const TRIAL_ANSWERS_NOTE: string;
export function answersLabel(count: number | null | undefined): string;
export function aiIncluded(view: View): boolean;
export function aiWrites(view: View): boolean;
export function allowanceMeter(view: View): { percent: number; text: string; renews: string; warning: string } | null;
export function allowanceNotice(view: View): { text: string; cta: string; href: string } | null;
export function writtenSentence(options: { written?: number; waiting?: number; start?: string }): string;
export function endedNote(view: View, waiting?: number): { title: string; summary: string; collecting: string } | null;
