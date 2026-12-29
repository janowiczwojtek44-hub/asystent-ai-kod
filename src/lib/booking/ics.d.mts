export type CalendarVisit = { id: string; title: string; startsAt: string; endsAt: string; location?: string; description?: string; url?: string; cancelled?: boolean; /** Termin jeszcze niepewny: kalendarz pokaże go jako wstępny. */ tentative?: boolean; updatedAt?: string };
export declare function visitsCalendar(options: { name: string; visits: CalendarVisit[] }): string;
