import test from "node:test";
import assert from "node:assert/strict";
import { stub } from "./helpers-alias.mjs";
import { memoryDb } from "./helpers-db.mjs";
import { fakeQueue } from "./helpers-queue.mjs";

// Prawdziwy procesor skrzynki. Podstawione są tylko: odpowiedź AI, licznik zużycia i konto WhatsApp.
stub("@/lib/ai/provider", `
  export const getOrganizationAiProvider = async () => ({ ok: true, config: { source: "platform", provider: "openrouter", model: "test" } });
  export const reservedModel = config => config.source + ":" + config.provider + ":" + config.model;
  export const createAiTaskResponse = async (_organization, task, request) => ({ ok: true, model: "test", payload: { text: JSON.stringify(await globalThis.answerAsAi(task, request)) } });
  export const providerErrorMessage = code => code;
  export const taskText = payload => payload.text;`);
stub("@/lib/ai/usage", "export const recordAiUsage = async () => {};");
stub("@/lib/integrations/whatsapp-server", `
  export const getWhatsAppConfig = async () => ({ phoneNumberId: "1", accessToken: "test-token-".repeat(4) });
  export const graphVersion = () => "v27.0";`);
stub("@/lib/booking/reply", "export const calendarFacts = async () => globalThis.calendar;");
stub("@/lib/inbox/mailbox-server", "export const lookOutside = async (...args) => globalThis.lookOutside(...args);");
const { processInboxCase, runInboxQueue } = await import("@/lib/inbox/processor");
const { replyToCase } = await import("@/lib/inbox/send");
const { answerGaps, loadGaps, postTopics } = await import("@/lib/knowledge/gaps-server");
const { draftAgain } = await import("@/lib/inbox/redraft");

const ORG = "org-1", USER = "user-1", ago = minutes => new Date(Date.now() - minutes * 60_000).toISOString();
const message = (extra = {}) => ({ id: "case-1", organization_id: ORG, channel: "whatsapp", source_message_id: "m1", source_thread_id: "48601234567", source_account_id: "1",
  sender: "Anna Nowak <+48601234567>", subject: "", message_body: "Dzień dobry, ile kosztuje strzyżenie? Anna Nowak, tel. 601 234 567", received_at: ago(5), created_at: ago(5), updated_at: ago(5),
  ai_paused: false, reply_status: "none", reply_draft: null, status: "new", category_keys: null, summary: null, priority: 0, important_reason: null, suggested_action: null, last_analyzed_at: null,
  last_error_code: null, needs_ai_reply: false, ai_attempts: 0, ai_retry_at: null, ai_fingerprint: null, send_lock_at: null, ...extra });
const triaged = extra => message({ last_analyzed_at: ago(4), needs_ai_reply: true, category_keys: ["question"], summary: "Anna Nowak pyta o cenę i prosi o telefon pod 601 234 567", ...extra });
const database = (cases, mode = "automatic", { calendar = null, knowledge = [] } = {}) => { globalThis.calendar = calendar; const db = memoryDb({ organization_ai_knowledge: knowledge.map(content => ({ organization_id: ORG, title: "Zespół", content, applies_to: ["general"], applies_when: "", is_active: true, valid_from: ago(9999), valid_until: null, updated_at: ago(9999) })), inbox_cases: cases, inbox_channel_settings: [{ organization_id: ORG, channel: "whatsapp", mode, languages: ["pl"], tone: "professional", forbidden_topics: [] }],
  inbox_categories: [{ organization_id: ORG, category_key: "question", name: "Pytanie", description: "", priority: 40, notify_owner: false, allow_auto_reply: true }, { organization_id: ORG, category_key: "complaint", name: "Reklamacje", description: "", priority: 100, notify_owner: true, allow_auto_reply: false }],
  organization_members: [{ organization_id: ORG, user_id: USER, role: "owner" }], business_profiles: [{ organization_id: ORG, business_name: "Salon Testowy", prices: "Strzyżenie: 60 zł", opening_hours: "pon-pt 9-17" }] },
{ rpc: { next_inbox_ai_cases: fakeQueue(() => db, id => !globalThis.withoutPlan?.includes(id)), reserve_scheduled_ai_usage: "reservation-1", system_admin_resolve_feature_access: false, visits_feature_enabled: Boolean(calendar) } }); return db; };
const reply = { reply: "Dzień dobry Pani [OSOBA_1], strzyżenie kosztuje 60 zł.", can_answer: true, missing_information: "", needs_owner: false };

let sent = [], asked = [];
globalThis.fetch = async (_url, options) => { sent.push(JSON.parse(options.body).text.body); return new Response(JSON.stringify({ messages: [{ id: "wamid.1" }] }), { status: 200, headers: { "content-type": "application/json" } }); };
/** AI odpowiada podanym tekstem; \`meanwhile\` to, co dzieje się w firmie, zanim skończy pisać. */
const ai = (answer, meanwhile = () => {}) => { sent = []; asked = []; globalThis.answerAsAi = async (task, request) => { asked.push(request.input); await meanwhile(); return task === "comment_analysis" ? { results: [{ id: "m1", categories: ["question"], summary: "[OSOBA_1] pyta o cenę", important_reason: "", suggested_action: "Oddzwoń: [TELEFON_1]", priority: 40, needs_owner: false, needs_reply: true }] } : answer; }; };

test("AI nie widzi nazwiska ani telefonu: ani w treści, ani w streszczeniu z segregowania", async () => {
  ai(reply);
  const earlier = message({ id: "case-0", message_body: "Tu Anna Nowak, poprzedni numer to 502 111 222", received_at: ago(3000), updated_at: ago(2990), last_analyzed_at: ago(2999), status: "resolved", reply_status: "sent", reply_draft: "Pani Anna Nowak, zapraszamy" });
  const db = database([message(), earlier]);
  const first = await processInboxCase(db, ORG, USER, "case-1");
  assert.equal(first.outcome, "sent", first.message);
  assert.equal(asked.length, 2, "segregowanie i odpowiedź");
  for (const secret of ["Anna", "Nowak", "601 234 567", "502 111 222", "601234567"]) for (const input of asked) assert.ok(!input.includes(secret), `${secret} w: ${input}`);
  // Właściciel widzi prawdziwe dane, klient dostaje odpowiedź ze swoim imieniem.
  assert.equal(db.tables.inbox_cases[0].summary, "Anna Nowak pyta o cenę");
  assert.equal(db.tables.inbox_cases[0].suggested_action, "Oddzwoń: 601 234 567");
  assert.match(asked[1], /\[OSOBA_1\] pyta o cenę/);
  assert.deepEqual(sent, ["Dzień dobry Pani Anno, strzyżenie kosztuje 60 zł."]);
});

test("na pytanie sprzed tygodni AI przeprasza za zwłokę i wie, kiedy klient napisał", async () => {
  const DAY = 24 * 60, write = async (cases, options) => {
    ai(reply); const answer = globalThis.answerAsAi; let rules = "";
    globalThis.answerAsAi = (task, request) => { rules = request.instructions; return answer(task, request); };
    await processInboxCase(database(cases, "suggest"), ORG, USER, "case-1", options);
    return { rules, message: JSON.parse(asked[0]).message };
  };
  const late = await write([triaged({ received_at: ago(20 * DAY) })]);
  assert.equal(late.message.waitingDays, 20); assert.match(late.message.writtenOn, /^[a-ząćęłńóśźż]+, \d+ [a-ząćęłńóśźż]+ 20\d\d$/); assert.notEqual(late.message.writtenOn, late.message.today);
  assert.match(late.rules, /czeka na odpowiedź od 20 dni\. Zacznij od krótkich przeprosin/);
  const fresh = await write([triaged()]);
  assert.ok(!("waitingDays" in fresh.message)); assert.doesNotMatch(fresh.rules, /przeprosin/);
  // Klient przypomniał się dziś, ale pierwsze pytanie czeka od dziesięciu dni.
  const again = await write([triaged({ id: "case-0", source_message_id: "m0", received_at: ago(10 * DAY), message_body: "Ile kosztuje strzyżenie?", needs_ai_reply: false }), triaged()]);
  assert.equal(again.message.waitingDays, 10); assert.equal(again.message.writtenOn, again.message.today);
  const comment = await write([triaged({ channel: "facebook_comments", received_at: ago(20 * DAY) })], { force: true });
  assert.ok(!("waitingDays" in comment.message), "pod postem nikt nie przeprasza za zwłokę");
});

test("właściciel zdążył coś zrobić, gdy AI pisało: automat nic nie wysyła i niczego nie nadpisuje", async () => {
  for (const [what, change] of [["odpisał", { reply_status: "sent", reply_draft: "Moja odpowiedź", status: "resolved" }], ["zaplanował odpowiedź", { reply_status: "approved", reply_draft: "Jutro oddzwonię" }],
    ["zamknął sprawę", { status: "resolved" }], ["wyłączył AI", { ai_paused: true }]]) {
    const db = database([triaged()]), item = db.tables.inbox_cases[0];
    ai(reply, () => Object.assign(item, change));
    const result = await processInboxCase(db, ORG, USER, "case-1");
    assert.equal(result.outcome, "skipped", what); assert.deepEqual(sent, [], what);
    for (const [key, value] of Object.entries(change)) assert.equal(item[key], value, `${what}: ${key}`);
    assert.ok(!(db.tables.inbox_case_history || []).some(entry => entry.event_type === "reply_drafted"), what);
  }
});

test("klient nie podsunie automatowi ceny, nawet gdy ten odpisałby samo „tak”", async () => {
  const write = async (question, answer, before = []) => { ai({ ...reply, used_facts: [1], reply: answer }); const db = database([triaged({ message_body: question }), ...before], "automatic"), result = await processInboxCase(db, ORG, USER, "case-1"); return { row: db.tables.inbox_cases[0], result, rules: asked }; };
  for (const answer of ["Tak, zrobimy za 50 zł.", "Tak, zapraszamy!", "Tak, za tyle zrobimy."]) {
    const { row, result } = await write("Zrobicie strzyżenie za 50 zł?", answer);
    assert.deepEqual([result.outcome, row.reply_status, sent.length], ["drafted", "suggested", 0], answer); assert.deepEqual(row.ai_sources.asked, ["50 zł"], answer); assert.match(result.message, /Sprawdź kwotę/);
  }
  assert.deepEqual((await write("Mam 40-60 zł, zrobicie?", "Tak, zapraszamy!")).row.ai_sources.asked, ["40-60 zł"]);
  assert.equal((await write("Czy strzyżenie nadal kosztuje 60 zł?", "Tak, strzyżenie kosztuje 60 zł.")).result.outcome, "sent", "kwotę zna firma");
  // Kwota z wcześniejszej wiadomości klienta też nie jest ceną, a ta, którą podał właściciel, już tak.
  const earlier = extra => triaged({ id: "case-0", source_message_id: "m0", received_at: ago(3000), created_at: ago(3000), updated_at: ago(2900), needs_ai_reply: false, status: "resolved", reply_status: "sent", ...extra });
  assert.equal((await write("To jak, pasuje?", "Tak, zapraszamy!", [earlier({ message_body: "Dam 50 zł za strzyżenie", reply_draft: "Sprawdzę i dam znać." })])).result.outcome, "drafted");
  assert.equal((await write("Czyli 50 zł?", "Tak, 50 zł.", [earlier({ message_body: "Ile za samą grzywkę?", reply_draft: "Grzywka to 50 zł." })])).result.outcome, "sent");
  const quoted = await write("Tak, poproszę.\n\nW dniu 20.12.2026 Salon napisał(a):\n> Zrobimy to za 50 zł", "Dobrze, zapraszamy za 50 zł.");
  assert.equal(quoted.result.outcome, "drafted", "cytat klient mógł napisać sam");
});

test("kolejka omija firmę, której wiadomości wziął już inny takt, i obsługuje następną", async () => {
  ai(reply);
  const db = database([triaged({ id: "obca", source_message_id: "o1", organization_id: "org-bez-ludzi", created_at: ago(900) }), triaged()], "suggest");
  db.tables.inbox_channel_settings.push({ organization_id: "org-bez-ludzi", channel: "whatsapp", mode: "suggest" });
  const result = await runInboxQueue(db);
  assert.deepEqual([result.organizationId, result.caseId, result.outcome], [ORG, "case-1", "drafted"], "firma bez właściciela nie zatrzymuje pozostałych");
  const down = database([triaged()]); down.rpc = async () => ({ data: null, error: { code: "57014" } });
  await assert.rejects(runInboxQueue(down), /inbox_queue_unavailable/, "awaria trafia do dziennika, a nie wygląda jak pusta kolejka");
});

test("ta sama wiadomość dostaje gotowy szkic tylko przez godzinę, a potem nowy", async () => {
  const first = age => triaged({ needs_ai_reply: false, reply_status: "suggested", reply_draft: "Strzyżenie kosztuje 50 zł.", needs_reply: true, last_analyzed_at: ago(age), received_at: ago(age), created_at: ago(age) });
  const again = { id: "case-2", source_message_id: "m2", received_at: ago(1), created_at: ago(1), last_analyzed_at: null, needs_ai_reply: false, category_keys: null, summary: null };
  const { messageFingerprint } = await import("../src/lib/inbox/queue.mjs");
  for (const [what, before, copied] of [["świeży", [first(30)], true], ["stary", [first(90)], false],
    // Kopia zrobiona przed chwilą ma ten sam, stary szkic.
    ["kopia starego", [first(90), first(5)], false]]) {
    ai(reply); const db = database([...before.map((row, index) => ({ ...row, id: `case-0${index}`, source_message_id: `m0${index}` })), message(again)], "suggest");
    const fingerprint = messageFingerprint(db.tables.inbox_cases[0].sender, `\n${db.tables.inbox_cases[0].message_body}`); for (const row of db.tables.inbox_cases.slice(0, -1)) row.ai_fingerprint = fingerprint;
    await runInboxQueue(db); const row = db.tables.inbox_cases.at(-1);
    assert.equal(row.ai_fingerprint, fingerprint, what); assert.equal(asked.length, 0, `${what}: segregowanie jest skopiowane`);
    assert.deepEqual([row.reply_status, row.reply_draft, row.needs_ai_reply], copied ? ["suggested", "Strzyżenie kosztuje 50 zł.", false] : ["none", null, true], what);
    if (!copied) { await runInboxQueue(db); assert.match(db.tables.inbox_cases.at(-1).reply_draft, /60 zł/, "nowy szkic ma aktualną cenę"); }
  }
});

test("dwa takty kolejki naraz wysyłają jedną odpowiedź", async () => {
  ai(reply);
  const db = database([triaged()]);
  await Promise.all([runInboxQueue(db), runInboxQueue(db), processInboxCase(db, ORG, USER, "case-1")]);
  assert.equal(sent.length, 1);
  assert.equal(db.tables.inbox_cases[0].reply_status, "sent");
  assert.equal(await runInboxQueue(db), null, "nic już nie czeka");
});

test("nowy szkic na prośbę człowieka nie rusza sprawy, na którą ktoś w międzyczasie odpisał", async () => {
  const db = database([triaged({ reply_status: "suggested", reply_draft: "Stary szkic", needs_ai_reply: false })], "suggest"), item = db.tables.inbox_cases[0];
  ai(reply);
  assert.equal((await processInboxCase(db, ORG, USER, "case-1", { force: true })).outcome, "drafted");
  assert.equal(item.reply_draft, "Dzień dobry Pani Anno, strzyżenie kosztuje 60 zł."); assert.deepEqual(sent, [], "człowiek wysyła sam");
  ai(reply, () => Object.assign(item, { reply_status: "sent", reply_draft: "Moja odpowiedź" }));
  assert.equal((await processInboxCase(db, ORG, USER, "case-1", { force: true })).outcome, "skipped");
  assert.equal(item.reply_draft, "Moja odpowiedź");
});

test("szkic AI zostaje obok tego, co wysłał człowiek", async () => {
  ai(reply);
  const db = database([triaged()], "suggest"), item = db.tables.inbox_cases[0];
  await processInboxCase(db, ORG, USER, "case-1");
  assert.equal(item.ai_draft, "Dzień dobry Pani Anno, strzyżenie kosztuje 60 zł."); assert.equal(item.reply_draft, item.ai_draft);
  await replyToCase(db, ORG, USER, item, "Hej Aniu, 60 zł, wpadaj!");
  assert.equal(item.reply_draft, "Hej Aniu, 60 zł, wpadaj!");
  assert.equal(item.ai_draft, "Dzień dobry Pani Anno, strzyżenie kosztuje 60 zł.", "oryginał AI nie znika");
  // Oferta z cennika wysłana w tej samej sprawie nie jest poprawionym szkicem AI.
  await replyToCase(db, ORG, USER, item, "Oferta 12/2026: https://example.pl/oferta/x", { kind: "again" });
  assert.equal(item.ai_draft, null);
});

const edited = (id, sender, ai_draft, reply_draft, extra = {}) => message({ id, sender, source_thread_id: id, ai_draft, reply_draft, reply_status: "sent", reply_edited: true, status: "resolved", last_analyzed_at: ago(9000), received_at: ago(9000), updated_at: ago(8000), ...extra });
test("AI dostaje styl z poprawek właściciela, ale nie cudze dane", async () => {
  ai(reply);
  const db = database([triaged(), edited("e1", "Piotr Lis <+48502333444>", "Dzień dobry Panie Piotrze, wizyta kosztuje 80 zł, zapraszamy 12.05 o 14:30.", "Hej Piotrek! 80 zł, wpadaj 12.05 o 14:30 😊"),
    edited("e2", "Ewa Dudek", "Dziękujemy za komentarz pod postem.", "Dzięki Ewa!!", { channel: "facebook_comments" }), edited("e3", "Jan", "Tego nikt nie poprawił, więc nie jest przykładem.", "Tego nikt nie poprawił", { reply_edited: false })]);
  await processInboxCase(db, ORG, USER, "case-1");
  assert.deepEqual(JSON.parse(asked[0]).styleExamples, [{ ai: "Dzień dobry Panie {imię}, wizyta kosztuje {liczba} zł, zapraszamy {liczba} o {liczba}.", owner: "Hej {imię}! {liczba} zł, wpadaj {liczba} o {liczba} 😊" }]);
  for (const secret of ["Piotr", "Lis", "502333444", "Ewa", "14:30"]) assert.ok(!asked[0].includes(secret), secret);
  ai(reply);
  await processInboxCase(database([triaged()]), ORG, USER, "case-1");
  assert.ok(!("styleExamples" in JSON.parse(asked[0])), "bez poprawek nie ma pustego pola");
});

test("zasłona z przykładu stylu nigdy nie dociera do klienta", async () => {
  ai({ ...reply, reply: "Hej {imię}! Strzyżenie kosztuje 60 zł." });
  await processInboxCase(database([triaged()]), ORG, USER, "case-1");
  assert.deepEqual(sent, ["Hej! Strzyżenie kosztuje 60 zł."]);
  ai({ ...reply, reply: "Hej, to {liczba} zł, zadzwoń: {dane}" });
  const db = database([triaged()]), result = await processInboxCase(db, ORG, USER, "case-1");
  assert.equal(result.code, "invalid_ai_output"); assert.deepEqual(sent, []); assert.equal(db.tables.inbox_cases[0].reply_draft, null);
});

test("imię pracownika z danych firmy AI widzi, a imię klientki nie", async () => {
  ai(reply);
  await processInboxCase(database([triaged({ message_body: "Czy Kasia ma wolne w piątek? Byłam u niej z Moniką. Anna Nowak" })], "automatic", { knowledge: ["Kasia strzyże, Bartek robi brody"] }), ORG, USER, "case-1");
  assert.equal(JSON.parse(asked[0]).message.body, "Czy Kasia ma wolne w piątek? Byłam u niej z [OSOBA_1]. [OSOBA_2]");
});

const unknown = { reply: "Dzień dobry, sprawdzę i dam znać.", can_answer: false, missing_information: "cena strzyżenia brody dla [OSOBA_1]", needs_owner: false };
test("czego AI nie wie, zostaje pytaniem do właściciela, a po dodaniu odpowiedzi pytanie się zamyka", async () => {
  ai(unknown);
  const other = { id: "gap-9", organization_id: ORG, case_id: "case-9", question: "ile kosztuje strzyżenie brody", status: "open", closed_at: null, created_at: ago(500) }, foreign = { ...other, id: "gap-8", organization_id: "org-2" };
  const db = database([triaged()], "suggest"), item = db.tables.inbox_cases[0], gaps = db.tables.knowledge_gaps = [other, foreign];
  assert.equal((await processInboxCase(db, ORG, USER, "case-1")).outcome, "problem");
  assert.deepEqual(gaps.slice(2).map(({ organization_id, case_id, channel, question, details }) => ({ organization_id, case_id, channel, question, details })), [{ organization_id: ORG, case_id: "case-1", channel: "whatsapp", question: "cena strzyżenia brody dla klient", details: "" }]);
  assert.equal(item.important_reason, "cena strzyżenia brody dla klient", "tytuł notatki też bez nazwiska");
  assert.deepEqual((await loadGaps(db, ORG, { openOnly: true })).map(({ question, count }) => [question, count]), [["Ile kosztuje strzyżenie brody", 2]]);
  assert.deepEqual([await postTopics(db, ORG), await postTopics(db, ORG, { answeredOnly: true })], [[{ question: "Ile kosztuje strzyżenie brody", answered: false }], []], "szkice, które powstają same, nie piszą o tym, czego firma jeszcze nie wyjaśniła");

  await processInboxCase(db, ORG, USER, "case-1", { force: true });
  assert.equal(gaps.length, 3, "to samo pytanie w tej samej wiadomości liczy się raz");

  ai(reply);
  await processInboxCase(db, ORG, USER, "case-1", { force: true });
  assert.deepEqual(gaps.map(gap => [gap.id === "gap-8" ? "cudza firma" : gap.case_id, gap.status]), [["case-9", "answered"], ["cudza firma", "open"], ["case-1", "answered"]]);
  assert.deepEqual(await postTopics(db, ORG, { answeredOnly: true }), [{ question: "Ile kosztuje strzyżenie brody", answered: true }], "firma już odpowiedziała, więc jest o czym pisać");

  Object.assign(item, { last_error_code: null }); ai(unknown);
  await processInboxCase(db, ORG, USER, "case-1", { force: true });
  assert.equal(gaps[2].status, "open", "odpowiedź nie wystarczyła, więc pytanie wraca"); assert.equal(gaps[2].closed_at, null);
  assert.equal((await answerGaps(db, ORG, {})).closed, 0, "bez wskazania niczego nie zamykamy");
});

test("gdy AI nie nazwie braku, pytaniem jest streszczenie bez danych klienta, a niesprawdzony dzień to nie brak wiedzy", async () => {
  ai({ ...unknown, missing_information: "" });
  const db = database([triaged()], "suggest");
  await processInboxCase(db, ORG, USER, "case-1");
  assert.equal(db.tables.knowledge_gaps[0].question, "klient pyta o cenę i prosi o telefon pod numer telefonu");
  ai({ ...unknown, missing_information: "trzeba sprawdzić 15 lipca" });
  const later = database([triaged({ message_body: "Czy jest wolny termin 15 lipca?" })], "suggest", { calendar: { kind: "visits", asked: { day: "15 lipca", notOpenYet: true } } });
  assert.equal((await processInboxCase(later, ORG, USER, "case-1")).outcome, "problem");
  assert.equal(later.tables.knowledge_gaps?.length || 0, 0);
});

test("reklamacja czeka na decyzję właściciela: nic nie wychodzi samo i nie trafia do pytań bez odpowiedzi", async () => {
  ai({ reply: "Dzień dobry, właściciel się tym zajmie i odpowie.", can_answer: false, missing_information: "szczegóły reklamacji strzyżenia", needs_owner: true });
  const db = database([triaged({ category_keys: ["complaint"], status: "owner_decision", important_reason: "Klientka żąda zwrotu 60 zł", priority: 100 })]), item = db.tables.inbox_cases[0];
  const result = await processInboxCase(db, ORG, USER, "case-1");
  assert.equal(result.outcome, "drafted"); assert.match(result.message, /wymaga Twojej decyzji/); assert.deepEqual(sent, []);
  assert.deepEqual([item.status, item.last_error_code, item.important_reason, item.reply_status], ["owner_decision", null, "Klientka żąda zwrotu 60 zł", "suggested"]);
  assert.equal(db.tables.knowledge_gaps?.length || 0, 0);
});

test("„brak” albo „niepotrzebne” od AI to nie pytanie", async () => {
  for (const missing_information of ["brak", "Brak.", "niepotrzebne", "nie dotyczy", "N/A", "-", "brak informacji"]) {
    // Sprawa do decyzji: niczego nie brakuje.
    ai({ ...unknown, missing_information, needs_owner: true });
    let db = database([triaged()]), item = db.tables.inbox_cases[0];
    assert.equal((await processInboxCase(db, ORG, USER, "case-1")).outcome, "drafted", missing_information);
    assert.deepEqual([item.last_error_code, item.important_reason, db.tables.knowledge_gaps?.length || 0, sent.length], [null, "Wymaga decyzji właściciela.", 0, 0], missing_information);
    // AI nie umie odpowiedzieć, ale nie mówi, czego nie wie: zostaje streszczenie.
    ai({ ...unknown, missing_information });
    db = database([triaged()]); item = db.tables.inbox_cases[0];
    assert.equal((await processInboxCase(db, ORG, USER, "case-1")).outcome, "problem", missing_information);
    assert.equal(item.important_reason, "AI nie znalazło odpowiedzi w bazie wiedzy."); assert.match(db.tables.knowledge_gaps[0].question, /^klient pyta o cenę/);
  }
});

test("pytanie zostaje otwarte, dopóki AI naprawdę nie zna odpowiedzi, a potem się zamyka", async () => {
  ai(unknown);
  const db = database([triaged()], "suggest"), gaps = () => db.tables.knowledge_gaps.map(gap => gap.status);
  await processInboxCase(db, ORG, USER, "case-1");
  ai({ ...unknown, missing_information: "", needs_owner: true });
  await processInboxCase(db, ORG, USER, "case-1", { force: true });
  assert.deepEqual(gaps(), ["open"]);
  ai(reply);
  await processInboxCase(db, ORG, USER, "case-1", { force: true });
  assert.deepEqual(gaps(), ["answered"]);
});

test("AI najpierw nazywa, czego nie wie, a dopiero potem pisze odpowiedź", async () => {
  ai(reply);
  const answer = globalThis.answerAsAi; let request;
  globalThis.answerAsAi = async (task, input) => { request = input; return answer(task, input); };
  await processInboxCase(database([triaged()], "suggest"), ORG, USER, "case-1");
  const { properties, required } = request.text.format.schema;
  assert.deepEqual(Object.keys(properties).slice(0, 5), ["missing_information", "can_answer", "needs_owner", "used_facts", "reply"]); assert.deepEqual(required, Object.keys(properties));
  assert.match(request.instructions, /Brak informacji to nie odmowa/); assert.match(request.instructions, /Brakuje tylko tego, o co klient zapytał/); assert.match(request.instructions, /niczego nie obiecuj, nie odmawiaj/);
});

test("automat nie wysyła odpowiedzi, która sama mówi, że ktoś coś sprawdzi, choć AI uznało ją za pełną", async () => {
  ai({ ...reply, reply: "Pokój jest wolny. Co do psa, sprawdzimy to i damy znać.", missing_information: "czy można przyjechać z psem" });
  const db = database([triaged()]), item = db.tables.inbox_cases[0];
  assert.equal((await processInboxCase(db, ORG, USER, "case-1")).outcome, "problem"); assert.deepEqual(sent, []);
  assert.deepEqual([item.important_reason, item.reply_status, db.tables.knowledge_gaps[0].question], ["czy można przyjechać z psem", "suggested", "czy można przyjechać z psem"]);
});

test("odpowiedź z wtrąconym obcym słowem nie trafia ani do klienta, ani do szkicu", async () => {
  ai({ ...reply, reply: "Dzień dobry, nie mamy informacji o 수용 psów." });
  const db = database([triaged()]), item = db.tables.inbox_cases[0], result = await processInboxCase(db, ORG, USER, "case-1");
  assert.equal(result.ok, false); assert.equal(result.code, "invalid_ai_output"); assert.deepEqual([sent, item.reply_draft, item.reply_status], [[], null, "none"]);
  // Klient pisze cyrylicą: odpowiedź cyrylicą jest w porządku.
  ai({ ...reply, reply: "Добрий день! Стрижка коштує 60 zł." });
  await processInboxCase(database([triaged({ message_body: "Добрий день, скільки коштує стрижка?", sender: "Олена <+48601234567>" })]), ORG, USER, "case-1");
  assert.deepEqual(sent, ["Добрий день! Стрижка коштує 60 zł."]);
});

const email = extra => triaged({ channel: "imap_email", source_message_id: "7:1", source_thread_id: "<m1@x>", sender: "Anna Nowak <anna@wp.pl>", ...extra });
const mailFirm = (cases, { mode = "automatic", drafts = null } = {}) => {
  const db = database(cases, mode);
  db.tables.inbox_channel_settings = mode === "off" ? [] : [{ organization_id: ORG, channel: "imap_email", mode, languages: ["pl"], tone: "professional", forbidden_topics: [] }];
  db.tables.mailbox_reviews = drafts === null ? [] : [{ organization_id: ORG, channel: "imap_email", drafts, requested_at: ago(10) }];
  return db;
};

test("automat przed wysłaniem maila zagląda do Wysłanych", async () => {
  for (const [state, outcome, status] of [["answered", "skipped", "none"], ["contacted", "drafted", "suggested"], ["unsure", "drafted", "suggested"]]) {
    ai(reply); let looked = 0;
    globalThis.lookOutside = async (_db, organization, user, item) => { looked++; assert.deepEqual([organization, user, item.id], [ORG, USER, "case-1"]); return state; };
    const db = mailFirm([email()]), result = await processInboxCase(db, ORG, USER, "case-1");
    assert.equal(result.outcome, outcome, state); assert.equal(looked, 1, state);
    assert.ok(!db.calls.some(call => call.values?.send_lock_at), `${state}: nic nie wychodzi`);
    if (state !== "answered") assert.equal(db.tables.inbox_cases[0].reply_status, status, state);
  }
});

test("automat nie odpisuje na wiadomość sprzed doby ani drugi raz temu samemu adresowi", async () => {
  globalThis.lookOutside = async () => { throw new Error("nie trzeba było sprawdzać"); };
  const day = 24 * 60, before = email({ id: "case-0", source_message_id: "7:0", source_thread_id: "<m0@x>", subject: "Automatyczna odpowiedź: urlop", sender: "ANNA@wp.pl", reply_status: "sent", status: "resolved", updated_at: ago(60), received_at: ago(70) });
  const other = { ...before, id: "case-2", sender: "Joanna <joanna@wp.pl>" };
  for (const [what, cases] of [["stara wiadomość", [email({ received_at: ago(day + 5) })]], ["bez daty", [email({ received_at: null })]], ["ten sam adres", [email(), before]]]) {
    ai(reply); const db = mailFirm(cases);
    assert.equal((await processInboxCase(db, ORG, USER, "case-1")).outcome, "drafted", what);
    assert.equal(db.tables.inbox_cases[0].reply_status, "suggested", what);
  }
  // Podobny adres to inna osoba: tu automat pyta już o Wysłane.
  ai(reply); let looked = 0; globalThis.lookOutside = async () => { looked++; return "contacted"; };
  await processInboxCase(mailFirm([email(), other]), ORG, USER, "case-1"); assert.equal(looked, 1);
});

test("szkice dla osób z przeglądu powstają na prośbę właściciela, także przy wyłączonym AI, i nic nie wychodzi samo", async () => {
  globalThis.lookOutside = async () => { throw new Error("szkic niczego nie wysyła"); };
  const review = () => [email({ in_review: true, last_analyzed_at: null, needs_ai_reply: false, category_keys: null, created_at: ago(9000), received_at: ago(9000) }), email({ id: "case-9", source_message_id: "7:9", last_analyzed_at: null, needs_ai_reply: false })];
  ai(reply);
  assert.equal(await runInboxQueue(mailFirm(review(), { mode: "off", drafts: false })), null, "bez prośby AI nie czyta poczty");
  const db = mailFirm(review(), { mode: "off", drafts: true }), only = { organizationId: ORG };
  assert.deepEqual(await runInboxQueue(db, only), { phase: "triage", organizationId: ORG, count: 1, ok: true, outcome: "triaged:1" });
  assert.equal(db.tables.inbox_cases[0].needs_reply, true);
  const second = await runInboxQueue(db, only);
  assert.equal(second.phase, "reply"); assert.equal(second.outcome, "drafted");
  assert.equal(db.tables.inbox_cases[0].reply_status, "suggested"); assert.match(db.tables.inbox_cases[0].reply_draft, /60 zł/);
  assert.equal(await runInboxQueue(db, only), null);
  assert.equal(db.tables.inbox_cases[1].last_analyzed_at, null, "wiadomości spoza przeglądu AI nadal nie czyta");
});

test("firma bez planu nie zajmuje kolejki AI: jej wiadomości czekają nietknięte", async () => {
  ai(reply); globalThis.withoutPlan = [ORG];
  const db = mailFirm([email({ last_analyzed_at: null, needs_ai_reply: false, category_keys: null })], { mode: "triage" });
  try { assert.equal(await runInboxQueue(db), null); } finally { globalThis.withoutPlan = null; }
  assert.equal(asked.length, 0); assert.equal(db.tables.inbox_cases[0].last_analyzed_at, null);
});

test("segregowanie zapisuje, czy klient w ogóle czeka na odpowiedź", async () => {
  const answers = { results: [{ id: "m1", categories: ["question"], summary: "Podziękowanie", important_reason: "", suggested_action: "", priority: 0, needs_owner: false, needs_reply: false }] };
  globalThis.answerAsAi = async () => answers;
  const db = mailFirm([email({ last_analyzed_at: null, needs_ai_reply: false, category_keys: null })], { mode: "triage" });
  await runInboxQueue(db);
  assert.equal(db.tables.inbox_cases[0].needs_reply, false);
  // Ta sama treść drugi raz: wynik jest skopiowany, a nie zgadywany.
  const { ai_fingerprint } = db.tables.inbox_cases[0];
  db.tables.inbox_cases[0].needs_reply = true;
  db.tables.inbox_cases.push(email({ id: "case-5", last_analyzed_at: null, needs_ai_reply: false, category_keys: null }));
  await runInboxQueue(db);
  assert.equal(db.tables.inbox_cases[1].ai_fingerprint, ai_fingerprint); assert.equal(db.tables.inbox_cases[1].needs_reply, true); assert.equal(db.tables.inbox_cases[1].needs_ai_reply, false);
});

test("po odpowiedzi właściciela asystent sam pisze jeszcze raz do wszystkich, którzy o to pytali", async () => {
  const DAY = 24 * 60, stuck = extra => triaged({ needs_ai_reply: false, last_error_code: "ai_missing_knowledge", status: "owner_decision", important_reason: "cena strzyżenia", reply_status: "suggested", reply_draft: "Sprawdzę i dam znać.", ai_draft: "Sprawdzę i dam znać.", ...extra });
  const cases = [stuck({ received_at: ago(9 * DAY), created_at: ago(9 * DAY) }), stuck({ id: "case-2", source_message_id: "m2", source_thread_id: "t2", sender: "Ewa Lis <+48600000002>", received_at: ago(DAY), created_at: ago(DAY) }),
    stuck({ id: "poprawiony", source_message_id: "m3", source_thread_id: "t3", sender: "Iga Sum <+48600000003>", reply_draft: "Pani Igo, oddzwonię o 17." }), stuck({ id: "odpisany", source_message_id: "m4", reply_status: "sent", status: "resolved" }), stuck({ id: "wstrzymany", source_message_id: "m5", ai_paused: true }),
    stuck({ id: "bez-ai", source_message_id: "m6", channel: "messenger" }), stuck({ id: "stary", source_message_id: "m7", received_at: ago(40 * DAY) }), stuck({ id: "cudzy", source_message_id: "m8", organization_id: "org-2" })];
  const db = database(cases, "suggest"), find = id => db.tables.inbox_cases.find(row => row.id === id);
  ai(reply);
  assert.equal(await runInboxQueue(db), null, "zanim właściciel odpowie, nic się nie dzieje");
  assert.equal(await draftAgain(db, ORG, cases.map(row => row.id)), 2);
  assert.deepEqual([find("poprawiony").reply_draft, find("odpisany").reply_status, find("wstrzymany").needs_ai_reply, find("bez-ai").needs_ai_reply, find("stary").needs_ai_reply, find("cudzy").needs_ai_reply], ["Pani Igo, oddzwonię o 17.", "sent", false, false, false, false]);
  assert.equal((await runInboxQueue(db)).caseId, "case-1", "sprawa sprzed dziewięciu dni też wraca"); assert.equal((await runInboxQueue(db)).caseId, "case-2");
  for (const id of ["case-1", "case-2"]) assert.deepEqual([find(id).reply_status, find(id).last_error_code, find(id).status, find(id).needs_ai_reply], ["suggested", null, "new", false], id);
  assert.match(find("case-2").reply_draft, /60 zł/); assert.deepEqual(sent, [], "to szkice, nic nie wychodzi samo");
  assert.equal(await draftAgain(db, ORG, []), 0); assert.equal(await runInboxQueue(db), null);
});

test("pod szkicem widać, skąd AI to wie: kod sprawdza numery faktów, a zmyślona kwota sama nie wychodzi", async () => {
  const knowledge = ["Strzyżenie z myciem trwa 45 minut."];
  const write = async (answer, mode = "suggest", item = {}) => { ai({ ...reply, ...answer }); const db = database([triaged(item)], mode, { knowledge }), result = await processInboxCase(db, ORG, USER, "case-1"); return { row: db.tables.inbox_cases[0], result, input: JSON.parse(asked[0]) }; };
  const good = await write({ used_facts: [1, 3, 3, 99, "1"], reply: "Strzyżenie kosztuje 60 zł i trwa 45 minut." });
  assert.deepEqual(good.input.factNumbers, { "company.prices": 1, "company.opening_hours": 2 }); assert.match(good.input.approvedKnowledge[0], /^Fakt 3: Zespół\n/);
  assert.deepEqual(good.row.ai_sources, { used: ["ceny z profilu firmy", "„Zespół” z bazy wiedzy"], unsure: [] });
  assert.deepEqual((await write({ used_facts: [2], reply: "Strzyżenie kosztuje 60 zł." })).row.ai_sources, null, "godziny nie mają nic wspólnego z tą odpowiedzią");
  assert.equal((await write({ used_facts: "wszystkie", reply: "Dziękujemy za wiadomość!" })).row.ai_sources, null);

  const invented = await write({ used_facts: [1], reply: "Strzyżenie kosztuje 80 zł." }, "automatic");
  assert.deepEqual([invented.result.outcome, invented.row.reply_status, sent.length], ["drafted", "suggested", 0]); assert.deepEqual(invented.row.ai_sources, { used: ["ceny z profilu firmy"], unsure: ["80 zł"] }); assert.match(invented.result.message, /Sprawdź kwotę/);
  const range = await write({ used_facts: [1], reply: "Strzyżenie kosztuje 40-60 zł." }, "automatic");
  assert.deepEqual([range.result.outcome, sent.length, range.row.ai_sources.unsure], ["drafted", 0, ["40-60 zł"]], "w zakresie liczą się obie kwoty");

  ai({ ...reply, reply: "Zgodnie z faktem 1 strzyżenie kosztuje 60 zł." });
  assert.equal((await processInboxCase(database([triaged()], "automatic"), ORG, USER, "case-1")).code, "invalid_ai_output"); assert.deepEqual(sent, [], "klient nie zobaczy numerów faktów");
});
