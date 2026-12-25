export type TradeWords = { nom: string; gen: string; acc: string; loc: string; few: string; many: string; fresh: string; booked: string; next: string; yours: string };
export type TradeService = { name: string; duration_min: number; recall_days?: number; prep_note?: string; place?: "onsite" | "client" | "remote"; capacity?: number };
export type ClientField = { key: string; label: string; placeholder: string; ask_online: boolean };
export type Trade = {
  key: string; name: string; at: string; match: string[]; mode: "visits" | "stays"; step: number; buffer: number; lead: number;
  words: TradeWords; staff: { kind: "person" | "station" | "room"; one: string; acc: string; many: string; hint: string; example: string };
  services: TradeService[]; rooms?: Array<{ name: string; capacity: number }>; fields: ClientField[];
};
export declare const TRADES: Trade[];
export declare function horizonFor(trade: Trade): number;
export declare function recallLabel(days: number): string;
export declare function bookCall(trade: Trade): string;
export declare function tradeByKey(key: string | null | undefined): Trade;
export declare function wordsFor(key: string | null | undefined): TradeWords;
export declare function tradeForIndustry(industry: string | null | undefined): Trade;
export declare function tradeForName(name: string | null | undefined): Trade | null;
