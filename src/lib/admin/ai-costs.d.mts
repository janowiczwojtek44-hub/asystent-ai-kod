export type AiCostFirm = { id: string; name: string; source: "platform" | "trial" | "manual" | "none"; plan: string | null; budgetUsd: number | null; spentUsd: number | null; costUsd: number; limit: number | null; used: number | null; endsAt: string | null; requests: number; failed: number; replies: number };
export type AiCosts = { from: string; totalUsd: number; firms: AiCostFirm[]; trialsActive: number; trialPoolUsd: number; trialSpentTodayUsd: number };
export function usd(value: number | null | undefined): string;
export function planLabel(firm: AiCostFirm): string;
export function usageLabel(firm: AiCostFirm): string;
