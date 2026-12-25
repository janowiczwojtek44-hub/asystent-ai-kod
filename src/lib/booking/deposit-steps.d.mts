import type { ClientEmailType } from "./messages.mjs";
import type { Deposit, DepositKind } from "./deposit.mjs";

export type DepositStep = "paid" | "unpaid" | "waive" | "ask" | "remind" | "returned" | "kept" | "unsettled";
/** change: kolumny tabeli `visits`, message: wiadomość do klienta po zapisaniu zmiany. */
export type StepResult = { change: Record<string, unknown>; message: ClientEmailType | null; error?: undefined } | { error: string; change?: undefined; message?: undefined };
type Item = { status: string; startsAt: string; priceGr?: number | null; deposit: Deposit | null };
type Rules = { deposit_kind: DepositKind; deposit_days: number; pay_account: string | null; pay_blik: string | null } | null | undefined;
export declare const NO_ACCOUNT: string;
export declare function canTakeDeposits(settings: Pick<NonNullable<Rules>, "pay_account" | "pay_blik"> | null | undefined): boolean;
export declare function askedDeposit(deposit: { gr: number; kind: DepositKind; days: number; startsAt: string | Date }, now?: Date): Record<string, unknown> & { status: "pending"; deposit_due_on: string };
export declare function acceptVisit(visit: Item, settings: Rules, now?: Date): StepResult;
export declare function moreTime(visit: { startsAt: string }, settings: Pick<NonNullable<Rules>, "deposit_days"> | null | undefined, now?: Date): string;
export declare function depositStep(step: DepositStep, visit: Item, options: { settings: Rules; amountGr?: number | null; now?: Date }): StepResult;
export declare function restoreVisit(visit: Item, status: string, settings: Pick<NonNullable<Rules>, "deposit_days"> | null | undefined, now?: Date): Record<string, unknown>;
export declare function movedDueOn(visit: Item, startsAt: string | Date, now?: Date): string | null;
