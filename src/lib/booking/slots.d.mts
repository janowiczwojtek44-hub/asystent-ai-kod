export type HoursRow = { weekday: number; is_open: boolean; opens_at: string | null; closes_at: string | null };
export type SlotSettings = {
  slot_step_min: number; lead_time_min: number; horizon_days: number; buffer_min: number;
  break_start: string | null; break_end: string | null; closed_on_holidays: boolean;
  checkin_time?: string; checkout_time?: string; min_nights?: number;
};
export type FixedTime = { weekday: number; time: string };
export type SlotService = { id: string; duration_min: number; capacity: number; resource_ids: string[]; fixed_times?: FixedTime[] };
export type SlotResource = { id: string; name?: string; kind: string; capacity: number; is_active: boolean; online?: boolean; price_gr?: number | null; hours?: Record<string, [string, string] | null> | null };
export type SlotVisit = { id: string; kind: string; status: string; service_id: string | null; resource_id: string | null; people: number | null; starts_at: string; ends_at: string };
export type Slot = { start: string; end: string; minutes: number; label: string; resourceIds: string[]; left: number };
export declare function defaultHours(rows: HoursRow[] | null | undefined): HoursRow[];
export declare function workingWindow(day: string, options: { hours: HoursRow[]; settings: Pick<SlotSettings, "closed_on_holidays">; resource?: Pick<SlotResource, "hours"> | null }): { from: number; to: number } | null;
export declare function longestDay(options: { hours: HoursRow[] | null | undefined; resources?: Array<Pick<SlotResource, "hours">> }): number;
export declare function createSlotFinder(context: {
  now?: Date; hours: HoursRow[]; settings: SlotSettings; service: SlotService; resources?: SlotResource[]; visits?: SlotVisit[];
  capacities?: Record<string, number>; busy?: Array<{ start: string; end: string }>; people?: number; resourceId?: string | null; ignoreVisitId?: string | null; onlineOnly?: boolean;
}): { day(key: string): Slot[]; check(from: number, to: number, day?: string, onDuty?: string[] | null): { resourceIds: string[]; left: number } | null; poolAt(start: string): string[]; candidates: string[] };
export declare function stayTimes(settings: Pick<SlotSettings, "checkin_time" | "checkout_time">): { checkin: number; checkout: number };
export declare function stayRooms(options: { arrival: string; departure: string; people?: number; rooms: SlotResource[]; visits: SlotVisit[]; settings: SlotSettings; onlineOnly?: boolean }): Array<{ id: string; name: string; nights: number; totalGr: number | null }>;
export declare function stayCalendar(options: { from: string; days: number; people?: number; rooms: SlotResource[]; visits: SlotVisit[]; settings: SlotSettings; now?: Date; onlineOnly?: boolean; names?: boolean }): Array<{ day: string; free: number; arrival: boolean; rooms?: string[] }>;
