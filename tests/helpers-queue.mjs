/**
 * Umowa funkcji next_inbox_ai_cases (0114) na bazie w pamięci. Prawdziwe zapytanie ma własny test: supabase/tests/0114_fair_queue_and_client_links.sql.
 * db: zwraca bazę, ready: czy firma ma plan.
 */
export function fakeQueue(db, ready = () => true) {
  const DAY = 24 * 60 * 60 * 1000, served = new Map(), since = days => new Date(Date.now() - days * DAY).toISOString();
  return ({ only_organization, only_phase, skip = [], max_rows = 20 }) => {
    const { inbox_cases = [], inbox_channel_settings = [], mailbox_reviews = [] } = db().tables, now = new Date().toISOString();
    const reviews = mailbox_reviews.filter(row => row.drafts && row.requested_at >= since(7));
    const allowed = (row, modes) => inbox_channel_settings.some(item => item.organization_id === row.organization_id && item.channel === row.channel && modes.includes(item.mode))
      || (row.in_review && reviews.some(item => item.organization_id === row.organization_id && item.channel === row.channel));
    const waits = { triage: row => row.last_analyzed_at === null && row.status === "new" && row.last_error_code === null && (row.in_review || row.created_at >= since(3)) && allowed(row, ["triage", "suggest", "automatic"]),
      reply: row => row.needs_ai_reply && row.status !== "resolved" && (row.in_review || row.created_at >= since(3) || row.last_error_code === "ai_missing_knowledge") && allowed(row, ["suggest", "automatic"]) };
    const open = inbox_cases.filter(row => row.reply_status === "none" && !row.ai_paused && (!row.ai_retry_at || row.ai_retry_at <= now) && (!only_organization || row.organization_id === only_organization) && !skip.includes(row.organization_id) && ready(row.organization_id));
    const turns = ["reply", "triage"].filter(phase => !only_phase || phase === only_phase).flatMap((phase, rank) => [...new Set(open.filter(waits[phase]).map(row => row.organization_id))].map(organization_id => {
      const rows = open.filter(row => row.organization_id === organization_id && waits[phase](row)).sort((a, b) => a.created_at < b.created_at ? -1 : 1);
      return { phase, rank, organization_id, rows, oldest: rows[0].created_at, last: served.get(`${organization_id}/${phase}`) || 0 };
    }));
    const next = turns.sort((a, b) => a.last - b.last || a.rank - b.rank || (a.oldest < b.oldest ? -1 : 1))[0];
    if (!next) return [];
    served.set(`${next.organization_id}/${next.phase}`, Math.max(0, ...served.values()) + 1);
    const rows = only_organization ? next.rows.sort((a, b) => a.received_at < b.received_at ? 1 : -1) : next.rows;
    return [{ phase: next.phase, organization_id: next.organization_id, case_ids: rows.slice(0, max_rows).map(row => row.id) }];
  };
}
