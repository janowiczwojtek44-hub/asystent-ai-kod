import type { HoursRow } from "../booking/slots.mjs";
type Priced = { name: string; priceGr: number | null };
type Offer = { services?: Array<Priced & { minutes: number }>; rooms?: Array<Priced & { capacity: number }> };
export declare function typicalHours(trade: string): HoursRow[];
export declare function mainHours(rows: HoursRow[]): { from: number; to: number; days: string; time: string } | null;
export declare function hoursProblem(rows: HoursRow[]): string;
export declare function hoursText(rows: HoursRow[]): string;
export declare function offerText(offer: Offer): string;
export declare function priceText(offer: Offer): string;
