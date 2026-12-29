export type DaySpan = { from: number; to: number; startsBefore: boolean; endsAfter: boolean };
export declare function daySpan(visit: { startsAt: string; endsAt: string }, day: string): DaySpan | null;
export declare function boardRange(windows: Array<{ from: number; to: number } | null>, spans: Array<{ from: number; to: number } | null>, fallback?: { from?: number; to?: number }): { from: number; to: number };
export declare function layoutColumn<T extends { from: number; to: number }>(items: T[]): Array<T & { lane: number; lanes: number }>;
export declare function columnMin(items: Array<{ lanes: number }>): number;
export declare function staySpan(visit: { startsAt: string; endsAt: string }, firstDay: string, days: number): { from: number; to: number; startsBefore: boolean; endsAfter: boolean } | null;
