export type GapStatus = "open" | "answered" | "dismissed";
export type GapRow = { id: string; case_id: string | null; question: string; status: GapStatus | string; created_at: string };
export type GapGroup = { ids: string[]; question: string; count: number; lastAt: string; caseId: string | null; /** Wszystkie rozmowy, w których padło to pytanie. */ caseIds: string[]; status: GapStatus };
export const QUESTION_LIMIT: number;
export function gapQuestion(text: string | null | undefined): string;
/** Czy tekst nazywa coś konkretnego. „Brak” albo „niepotrzebne” od AI to nie pytanie. */
export function namesSomething(text: string | null | undefined): boolean;
/** Zasada dla AI: post o pytaniu klientów nie może zgadywać odpowiedzi. */
export const QUESTION_POST_RULE: string;
/** Czy odpowiedź sama przyznaje, że czegoś nie wie, albo obiecuje, że ktoś to sprawdzi. */
export function admitsGap(reply: string | null | undefined): boolean;
export function sameQuestion(left: string, right: string): boolean;
export function groupGaps(rows: GapRow[]): GapGroup[];
