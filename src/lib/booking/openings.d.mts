import type { VisitOpening } from "@/lib/booking/types";

/** Zwolniony termin na ekranie Start. visitId: odwołana wizyta, takenVisitId: ta, która weszła na jej miejsce. */
export type DayOpening = VisitOpening & { visitId: string | null; takenVisitId: string | null; cause: "cancelled" | "moved"; takenAt: string | null; recoveredGr: number | null };
export declare function pickSlot<T extends { start: string; end: string }>(slots: T[], opening: { startsAt: string; endsAt: string }): T | null;
export declare function openingWords(opening: VisitOpening | null | undefined): string;
export declare function recovered(openings: Array<Pick<DayOpening, "status" | "cause" | "takenAt" | "recoveredGr">>, day: string): { count: number; gr: number };
export declare function recoveredText(result: { count: number; gr: number }): string;
