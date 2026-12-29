export type PeriodKind = "tydzien" | "miesiac" | "rok";
export type StatsPeriod = {
  kind: PeriodKind; from: string; to: string; current: boolean; start: string; end: string;
  compare: { from: string; start: string; end: string; label: string };
  previousDay: string; nextDay: string | null; label: string; sentence: string;
};
export declare const PERIODS: Array<[PeriodKind, string]>;
export declare function statsPeriod(input: { kind?: string; day?: string; now: Date | string; today: string }): StatsPeriod;
export declare function change(value: number, before: number, format?: (value: number) => string): string;
export declare function axisTop(max: number): number;

export function daysLabel(from: string, last: string, today?: string): string;
