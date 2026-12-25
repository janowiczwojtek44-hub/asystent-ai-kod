import type { BookingConfig } from "@/lib/booking/types";
import type { PublicDay, PublicNight, PublicOffer } from "@/lib/booking/public-page";
import type { SlotVisit } from "@/lib/booking/slots.mjs";

export type DemoVisit = SlotVisit & { title: string; who: string };
export type DemoConfig = BookingConfig & { visits: DemoVisit[] };
export type DemoRequest = {
  kind: "visit" | "stay"; serviceId?: string; resourceId?: string | null; start?: string; roomId?: string; unitId?: string | null; arrival?: string; departure?: string; /** Godzina przyjazdu „18:00”. */ time?: string | null; people: number;
  name: string; phone: string; email: string; address: string; note: string; details: Record<string, string>; marketing: boolean; earlier: boolean;
};
export type DemoLetter = { subject: string; lines: string[] };
export type DemoAfter = {
  title: string; when: string; day: string; minutes: number; email: boolean; marketing: boolean; spoken: string;
  calendar: Array<{ time: string; title: string; who: string; fresh: boolean }>; calendarOf: string;
  confirm: DemoLetter | null; sms: string; remind: (DemoLetter & { at: string }) | null; review: DemoLetter; invite: (DemoLetter & { at: string }) | null;
};
export declare function demoConfig(key: string, now?: Date): DemoConfig;
export declare function demoAnswers(config: DemoConfig, now?: Date): {
  days(query: { service: string; resource: string; people: number; from: string; days: number }): PublicDay[];
  nights(query: { from: string; days: number; people: number; room?: string }): PublicNight[];
  rooms(query: { arrival: string; departure: string; people: number; room?: string }): PublicOffer[];
};
export declare function demoAfter(config: DemoConfig, request: DemoRequest, now?: Date): DemoAfter;
export declare const DEMO_TRADES: string[];
export declare function demoDay(weekday: number, today: string): string;
