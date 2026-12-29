// Pętla wysyłki zaplanowanych wiadomości, bez zależności od bazy i dostawców —
// dostaje funkcje claim/send/finish, więc da się ją przetestować na atrapach.
import { nextScheduledStep } from "./scheduled-status.mjs";

/**
 * claim(limit)      -> wiersze przejęte atomowo (status: sending)
 * send(row)         -> { ok: true, account?, messageId? } | { ok: false, code, outcome }
 * finish(row, data) -> zapis wyniku; data.status: "sent" | "scheduled" | "failed"
 */
export async function processScheduledBatch({ claim, send, finish, limit = 3, now = () => Date.now(), log = () => {} }) {
  const rows = await claim(limit);
  if (!Array.isArray(rows)) return { claimed: 0, sent: 0 };
  let sent = 0;
  for (const row of rows) {
    let result;
    try { result = await send(row); }
    catch { result = { ok: false, code: "provider_error", outcome: "unknown" }; }
    const at = new Date(now()).toISOString();
    // Kłopot z zapisem jednego wyniku nie może zatrzymać wiadomości innych firm z tej samej paczki.
    const save = data => finish(row, data).catch(() => log({ id: row.id, code: "result_not_saved", outcome: "unknown", attempt: row.attempts, next: data.status }));
    if (result.ok) {
      sent++;
      await save({ status: "sent", sent_at: at, error_code: null, updated_at: at, account: result.account || null, messageId: result.messageId || null, threadId: result.threadId || null });
    } else {
      const step = nextScheduledStep(result.code, result.outcome, row.attempts, now());
      await save({ status: step.status, ...(step.sendAt ? { send_at: step.sendAt } : {}), error_code: step.errorCode, updated_at: at });
      log({ id: row.id, code: result.code, outcome: result.outcome, attempt: row.attempts, next: step.status });
    }
  }
  return { claimed: rows.length, sent };
}
