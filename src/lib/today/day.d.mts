import type { Deposit } from "../booking/deposit.mjs";
import type { TradeWords } from "../trades/presets.mjs";
import type { TodayItem } from "./plan.mjs";
import type { DayOpening } from "../booking/openings.mjs";

export type DayVisit = {
  id: string; kind: "visit" | "stay" | "block"; status: "pending" | "booked" | "confirmed" | "done" | "no_show"; title: string; startsAt: string; endsAt: string; people: number | null;
  who: string; address: string; resource: string; roomNumber?: string; arrival?: string | null; tone: number | null; hasEmail: boolean; remindable: boolean; deposit?: Deposit | null;
};
export type DayMatter = { id: string; kind: "visit" | "stay"; status: string; attention: "new" | "cancelled" | "moved" | "arrival" | null; arrival?: string | null; cancelledBy?: "owner" | "client" | "deadline" | null; title: string; startsAt: string; who: string; since: string | null; deposit?: Deposit | null };
export type WorkKind = "booked" | "replied" | "drafted" | "reminded" | "published" | "sorted";
export type DayOverview = {
  settings: { trade: string; mode: "visits" | "stays"; online: boolean; remindDay: boolean; remindSoon: boolean; checkin: string; checkout: string; askArrival?: boolean } | null;
  hours: { from: string; to: string } | null; rooms: number; mailbox: boolean; visits: DayVisit[]; matters: DayMatter[]; earlier: number;
  work: Array<{ slot: number; what: WorkKind; count: number }>;
  /** Zwolnione terminy: szukające chętnych i zapełnione dzisiaj. */
  openings?: DayOpening[];
};
export type DayEvent = { key: string; id: string; type: "visit" | "arrival" | "departure"; from: number; to: number; size: number; status: string; tone: number | null; who: string; title: string; resource: string; arrival?: string; people: number | null; deposit?: Deposit | null; day: string };
export type DayBar = { id: string; from: number; to: number; lane: number; kind: DayVisit["kind"]; tone: number | null; status: string };
export type NextEvent = { key: string; name: string; detail: string; tone: number | null; note: string; tomorrow: boolean; time: string; until: string; href: string };
export function dayEvents(visits: DayVisit[], day: string): DayEvent[];
export function dayBars(visits: DayVisit[], day: string): { bars: DayBar[]; lanes: number };
export function nextEvents(visits: DayVisit[], now: Date, limit?: number): { items: NextEvent[]; more: number };
export function daySummary(overview: Pick<DayOverview, "settings" | "visits" | "hours" | "rooms">, now: Date, words: TradeWords): string;
export function workSummary(work: DayOverview["work"], hours: DayOverview["hours"]): { dots: Array<{ at: number; size: 1 | 2 | 3 }>; text: string };
export function visitMatters(overview: Partial<DayOverview>, now: Date, words: TradeWords): Array<TodayItem & { rank: number }>;
