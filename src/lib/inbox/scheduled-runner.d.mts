export type FinishData = { status: string; sent_at?: string; send_at?: string; error_code: string | null; updated_at: string; account?: string | null; messageId?: string | null; threadId?: string | null };
export function processScheduledBatch<Row extends { id: string; attempts: number }>(input: {
  claim: (limit: number) => Promise<Row[] | null>;
  send: (row: Row) => Promise<{ ok: true; account?: string; messageId?: string; threadId?: string } | { ok: false; code: string; outcome: string }>;
  finish: (row: Row, data: FinishData) => Promise<void>;
  limit?: number; now?: () => number; log?: (entry: Record<string, unknown>) => void;
}): Promise<{ claimed: number; sent: number }>;
