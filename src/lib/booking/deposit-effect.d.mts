export type DepositEffect = { firms_with: number; percent_with: number; firms_without: number; percent_without: number; verdict: "lower" | "higher" | "unclear" };
/** Wiersz panelu administratora. Bez wyniku, dopóki w branży nie ma 5 firm w każdej z porównywanych grup. */
export type TradeEffect = { trade: string; agreed: number } & (DepositEffect | { [Key in keyof DepositEffect]: null });
export function effectSentence(effect: DepositEffect): string;
export function effectNote(effect: Pick<DepositEffect, "firms_with" | "firms_without">): string;
export function effectRow(effect: DepositEffect | { [Key in keyof DepositEffect]: null }): string;
export function agreedLabel(count: number): string;
