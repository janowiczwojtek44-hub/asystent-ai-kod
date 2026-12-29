import type { QuoteParameter } from "./engine.mjs";
type Bound = { unit: string; pricingMode: "fixed" | "range"; quantityParam: string | null; timesParam: string | null; rates: Array<{ param: string; amountGr: number | null }>; parameters: QuoteParameter[] };
export declare const PERSON_UNITS: string[];
export declare function pricedKeys(draft: Pick<Bound, "quantityParam" | "timesParam" | "rates">): Set<string>;
export declare function withUnit<T extends Bound>(draft: T, unit: string): T;
export declare function withMode<T extends Bound>(draft: T, pricingMode: T["pricingMode"]): T;
export declare function addRate<T extends Bound>(draft: T): T;
export declare function removeRate<T extends Bound>(draft: T, key: string): T;
