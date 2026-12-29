/** zadatek: firma, która odwołuje, oddaje podwójnie; zadatek_1x: oddaje tę samą kwotę. */
export type DepositKind = "zaliczka" | "zadatek" | "zadatek_1x";
export declare function refundRules(kind: DepositKind | null | undefined, own?: string): string;
export declare function isKeepable(kind: DepositKind | null | undefined): boolean;
export type DepositMode = "none" | "percent" | "fixed" | "chosen";
/** Zaliczka przypięta do rezerwacji. Terminy puste = jeszcze się nie wydarzyło. */
export type Deposit = { gr: number; kind: DepositKind; askedAt: string | null; dueOn: string | null; sentAt: string | null; paidAt: string | null; settledAt: string | null; kept: boolean };
export type DepositState = "none" | "planned" | "waiting" | "sent" | "late" | "paid" | "refund" | "returned" | "kept";
export type DepositRules = { deposit_mode: DepositMode; deposit_percent: number; deposit_fixed_gr: number | null };
/** note: co dana wpłata znaczy dla klienta, gdy firma nie wpisała własnych zasad. */
export type DepositWords = { nom: string; gen: string; acc: string; it: string; paid: string; returned: string; kept: string; arrived: string; came: string; note: string };
export declare function depositWords(kind: string | null | undefined): DepositWords;
export declare function depositFor(settings: DepositRules | null | undefined, item: { deposit_gr?: number | null } | null | undefined, priceGr: number | null | undefined): number | null;
export declare function depositRule(settings: DepositRules): string;
export declare function depositSentence(settings: (DepositRules & { deposit_kind: DepositKind }) | null | undefined, gr?: number | null): string;
export declare function depositDueOn(options: { days: number; startsAt: string | Date; now?: Date }): string;
export declare function depositState(visit: { status: string; deposit: Deposit | null | undefined }, now?: Date): DepositState;
export declare function waitsForDeposit(visit: { status: string; deposit?: Deposit | null }): boolean;
export declare function bankAccount(value: string | null | undefined): string;
export declare function formatAccount(digits: string | null | undefined): string;
export declare function depositCode(visitId: string): string;
export declare function transferTitle(visit: { id: string; kind: DepositKind; startsAt: string }): string;
export declare function transferQr(transfer: { account: string; amountGr: number; name: string; title: string }): string;
