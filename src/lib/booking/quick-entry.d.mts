export type QuickEntry = {
  kind: "visit" | "block"; name: string; phone: string; email: string; day: string | null; endDay: string | null; minutes: number | null;
  /** resourceId „card:…”: nazwa pasuje do kilku takich samych pokoi, więc którykolwiek z nich. */
  durationMin: number | null; priceGr: number | null; serviceId: string | null; resourceId: string | null; people: number | null; title: string; rest: string;
};
export declare function parseQuickEntry(input: unknown, options: { today: string; services?: Array<{ id: string; name: string }>; resources?: Array<{ id: string; name: string; kind: string; room_number?: string; twin_of?: string | null }> }): QuickEntry;
