export type InboxClassification = {
  categories: string[];
  summary: string;
  reason: string;
  action: string;
  priority: number;
  needsOwner: boolean;
  status: "new" | "waiting_payment" | "owner_decision";
};
export const DEFAULT_INBOX_CATEGORIES: Array<{ key: string; name: string; description: string; priority: number; notify: boolean; color: string }>;
export function parseInboxClassification(value: unknown): InboxClassification | null;
export function categoryAutoReply(notifyOwner: boolean, allowAutoReply: boolean): boolean;
