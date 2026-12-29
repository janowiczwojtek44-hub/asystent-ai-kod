export type Inquiry = {
  day: string | null; endDay: string | null; minutes: number | null; people: number | null; phone: string; email: string;
  serviceId: string | null; resourceId: string | null; part: { from: number; to: number } | null;
};
export type VisitFacts = {
  kind: "visits"; services: string[]; askedService: string | null;
  asked: { day: string; time: string | null; timeIsFree: boolean | null; freeTimes: string[]; notOpenYet?: true } | null;
  nearestFree: Array<{ day: string; times: string[] }>; bookingLink: string | null;
  /** Gotowe zdanie o zaliczce. Bez numeru konta: dane do wpłaty dostaje dopiero osoba z rezerwacją. */
  deposit: string | null;
};
export type StayFacts = {
  kind: "stays"; rooms: string[]; minNights: number;
  asked: { from: string; to: string; nights: number; people: number | null; freeRooms: Array<{ name: string; totalPrice: string | null; deposit: string | null }>; notOpenYet?: true } | null; bookingLink: string | null; deposit: string | null;
};
export declare function asksForTime(text: unknown): boolean;
export declare function asksForPrice(text: unknown): boolean;
export declare function asksAboutOffer(text: unknown): boolean;
export declare function offerFacts(items: Array<{ name: string; facts?: string[]; features?: string[]; description?: string }>, options?: { focus?: string; limit?: number; text?: number }): string[];
export declare function readInquiry(text: unknown, options: { today: string; services?: Array<{ id: string; name: string }>; resources?: Array<{ id: string; name: string; kind: string }> }): Inquiry;
export declare function readLateInquiry(text: unknown, options: { written: string | null; today: string; services?: Array<{ id: string; name: string }>; resources?: Array<{ id: string; name: string; kind: string }> }): Inquiry;
export declare function visitFacts(options: {
  services?: string[]; service?: { name: string; facts?: string[] } | null; inquiry: Inquiry; days: Array<{ day: string; slots: Array<{ label: string }> }>; bookingUrl?: string; perDay?: number; limit?: number; lastDay?: string; deposit?: string;
}): VisitFacts;
export declare function stayFacts(options: {
  rooms?: string[]; inquiry: Inquiry; offers?: Array<{ name: string; totalGr: number | null; depositGr?: number | null }> | null; minNights?: number; bookingUrl?: string; lastDay?: string; deposit?: string;
}): StayFacts;
export declare function senderContact(sender: unknown, channel?: string): { name: string; email: string; phone: string };
export declare function factsText(facts: VisitFacts | StayFacts): string;
