import test from "node:test";
import assert from "node:assert/strict";
import { ACTIONABLE_CASES_FILTER, buildTodayPlan, countWaitingMessages, isActionableCase, waitingLabel } from "../src/lib/today/plan.mjs";

const now = new Date("2026-12-20T09:00:00Z");
const hoursAgo = hours => new Date(now.getTime() - hours * 3600000).toISOString();
const baseCase = { channel: "gmail", status: "new", reply_status: "none", last_error_code: null, priority: 10, category_keys: [], subject: "Pytanie", summary: null };

test("pusty dzień: brak spraw", () => {
  const plan = buildTodayPlan({ now, cases: [], posts: [], quotes: [], integrations: [] });
  assert.deepEqual(plan.items, []);
  assert.equal(plan.openMessages, 0);
});

test("najpierw zerwane połączenia, potem brak wiedzy, potem szkice — w każdej grupie najstarsze najpierw", () => {
  const plan = buildTodayPlan({
    now,
    cases: [
      { ...baseCase, id: "c1", sender: "Anna Nowak <anna@example.com>", reply_status: "suggested", received_at: hoursAgo(2) },
      { ...baseCase, id: "c2", sender: "Jan <jan@example.com>", reply_status: "suggested", received_at: hoursAgo(20) },
      { ...baseCase, id: "c3", sender: "Ola", last_error_code: "ai_missing_knowledge", received_at: hoursAgo(1) },
    ],
    posts: [], quotes: [],
    integrations: [{ provider: "google_gmail", connection_status: "reauthorization_required", connected_at: hoursAgo(300) }],
  });
  assert.deepEqual(plan.items.map(item => item.key), ["reconnect:google_gmail", "case:c3", "case:c2", "case:c1"]);
  assert.equal(plan.items[0].href, "/integrations#gmail");
  assert.equal(plan.items[2].title, "Zatwierdź odpowiedź: Jan");
  assert.equal(plan.items[2].href, "/inbox?case=c2");
  assert.equal(plan.items[1].kind, "missing_knowledge");
});

test("spam, powiadomienia i załatwione sprawy nie trafiają na listę; reszta to licznik", () => {
  const plan = buildTodayPlan({
    now,
    cases: [
      { ...baseCase, id: "n1", sender: "no-reply@bank.pl", reply_status: "suggested", received_at: hoursAgo(1) },
      { ...baseCase, id: "s1", sender: "Ktoś", category_keys: ["spam"], reply_status: "suggested", received_at: hoursAgo(1) },
      { ...baseCase, id: "d1", sender: "Ewa", status: "resolved", reply_status: "suggested", received_at: hoursAgo(1) },
      { ...baseCase, id: "d2", sender: "Ewa", reply_status: "sent", received_at: hoursAgo(1) },
      { ...baseCase, id: "o1", sender: "Piotr", received_at: hoursAgo(3) },
      { ...baseCase, id: "o2", sender: "Marek", received_at: hoursAgo(5), priority: 90 },
    ],
    posts: [], quotes: [], integrations: [],
  });
  assert.deepEqual(plan.items.map(item => item.key), ["case:o2"]);
  assert.equal(plan.items[0].title, "Pilne: Marek");
  assert.equal(plan.openMessages, 1);
});

test("Gmail po 7 dniach w trybie testowym Google trzeba odnowić", () => {
  const integrations = [{ provider: "google_gmail", connection_status: "connected", connected_at: hoursAgo(24 * 8) }];
  assert.equal(buildTodayPlan({ now, cases: [], posts: [], quotes: [], integrations, weeklyGoogle: true }).items[0]?.key, "reconnect:google_gmail");
  assert.equal(buildTodayPlan({ now, cases: [], posts: [], quotes: [], integrations, weeklyGoogle: false }).items.length, 0);
});

test("przyjęta oferta czeka na termin, dopóki nie ma wizyty", () => {
  const quote = { id: "q9", status: "zaakceptowana", customer_name: "Dorota", service_name: "Malowanie", responded_at: hoursAgo(5), created_at: hoursAgo(60) };
  const { items } = buildTodayPlan({ now, quotes: [{ ...quote, visits: [] }, { ...quote, id: "q10", visits: [{ id: "v1" }] }] });
  assert.deepEqual(items.map(item => [item.key, item.title, item.action, item.href]), [["quote:q9", "Klient przyjął ofertę: Dorota", "Umów termin", "/quotes/q9"]]);
});

test("wyceny i posty", () => {
  const plan = buildTodayPlan({
    now, cases: [], integrations: [],
    quotes: [
      { id: "q1", status: "do_zatwierdzenia", customer_name: "Kowalski", service_name: "Strzyżenie", created_at: hoursAgo(4) },
      { id: "q2", status: "wymaga_recznej_wyceny", customer_name: "", service_name: "Koloryzacja", created_at: hoursAgo(6) },
      { id: "q3", status: "otwarta", customer_name: "Nowak", opened_at: hoursAgo(3), responded_at: null, created_at: hoursAgo(50) },
      { id: "q4", status: "otwarta", customer_name: "Stary", opened_at: hoursAgo(80), responded_at: null, created_at: hoursAgo(90) },
    ],
    posts: [
      { id: "p1", status: "failed", platform: "facebook", body: "Promocja", last_error: "Token wygasł", updated_at: hoursAgo(2) },
      { id: "p2", status: "pending_approval", platform: "instagram", body: "Nowe zdjęcia", updated_at: hoursAgo(1) },
    ],
  });
  const keys = plan.items.map(item => item.key);
  assert.deepEqual(keys, ["post:p1", "quote:q2", "quote:q1", "post:p2", "quote:q3"]);
  assert.equal(plan.items.find(item => item.key === "quote:q2").title, "Wyceń ręcznie: Koloryzacja");
  assert.equal(plan.items.find(item => item.key === "quote:q3").href, "/quotes/q3");
  assert.equal(plan.items.find(item => item.key === "post:p2").href, "/social?tab=posts");
});

test("wiele propozycji postów to jedna pozycja", () => {
  const posts = [1, 2, 3, 4].map(index => ({ id: `p${index}`, status: "pending_approval", platform: "facebook", body: `Post ${index}`, updated_at: hoursAgo(index) }));
  const plan = buildTodayPlan({ now, cases: [], posts, quotes: [], integrations: [] });
  assert.deepEqual(plan.items.map(item => item.key), ["posts:pending"]);
  assert.equal(plan.items[0].title, "4 propozycje postów czekają na zatwierdzenie");
});

test("czas oczekiwania po polsku", () => {
  assert.equal(waitingLabel(hoursAgo(0.2), now), "przed chwilą");
  assert.equal(waitingLabel(hoursAgo(0.5), now), "30 min");
  assert.equal(waitingLabel(hoursAgo(5), now), "5 godz.");
  assert.equal(waitingLabel(hoursAgo(30), now), "1 dzień");
  assert.equal(waitingLabel(hoursAgo(80), now), "3 dni");
  assert.equal(waitingLabel(null, now), "");
});

test("sprawa do decyzji właściciela pokazuje powód", () => {
  const plan = buildTodayPlan({ now, posts: [], quotes: [], integrations: [],
    cases: [{ ...baseCase, id: "x1", sender: "Klientka <k@example.com>", status: "owner_decision", important_reason: "Reklamacja usługi", received_at: hoursAgo(2) }] });
  assert.equal(plan.items[0].kind, "owner_decision");
  assert.equal(plan.items[0].title, "Twoja decyzja: Klientka");
  assert.equal(plan.items[0].detail, "Reklamacja usługi");
});

test("nieudany post mówi, gdzie miał się ukazać", () => {
  const plan = buildTodayPlan({ now, cases: [], quotes: [], integrations: [],
    posts: [{ id: "p9", status: "failed", platform: "instagram", body: "Zimowa promocja", updated_at: hoursAgo(1) }] });
  assert.equal(plan.items[0].detail, "Na Instagramie: Zimowa promocja");
});

test("pilne sprawy są przed zwykłymi szkicami, także gdy mają gotowy szkic i spraw jest ponad 12", () => {
  const drafts = Array.from({ length: 13 }, (_, index) => ({ ...baseCase, id: `d${index}`, sender: `Klient ${index}`, reply_status: "suggested", received_at: hoursAgo(30 + index) }));
  const plan = buildTodayPlan({ now, cases: [
    ...drafts,
    { ...baseCase, id: "boss", sender: "Reklamacja <r@example.com>", status: "owner_decision", reply_status: "suggested", important_reason: "Zwrot pieniędzy", received_at: hoursAgo(2) },
    { ...baseCase, id: "hot", sender: "Szybko", priority: 95, reply_status: "suggested", summary: "Termin na jutro", received_at: hoursAgo(1) },
  ] });
  assert.deepEqual(plan.items.slice(0, 2).map(item => item.key), ["case:boss", "case:hot"]);
  assert.equal(plan.items[0].kind, "owner_decision");
  assert.equal(plan.items[0].action, "Sprawdź i wyślij");
  assert.equal(plan.items[1].kind, "urgent_case");
  assert.equal(plan.items[1].tone, "urgent");
  assert.match(plan.items[1].detail, /^Szkic odpowiedzi jest gotowy\. Termin na jutro/);
  assert.equal(plan.items[2].kind, "approve_reply");
});

test("odpowiedź, która nie wyszła, jest na górze listy; zaplanowane nie wiszą w liczniku", () => {
  const plan = buildTodayPlan({ now, cases: [
    { ...baseCase, id: "f1", sender: "Ola <ola@example.com>", reply_status: "failed", received_at: hoursAgo(3) },
    { ...baseCase, id: "u1", sender: "Ela", reply_status: "unknown", received_at: hoursAgo(2) },
    { ...baseCase, id: "a1", sender: "Zaplanowana", reply_status: "approved", received_at: hoursAgo(2) },
    { ...baseCase, id: "s1", sender: "Szkic", reply_status: "suggested", received_at: hoursAgo(9) },
  ] });
  assert.deepEqual(plan.items.map(item => item.key), ["case:f1", "case:u1", "case:s1"]);
  assert.equal(plan.items[0].kind, "reply_failed");
  assert.equal(plan.items[0].title, "Odpowiedź nie została wysłana: Ola");
  assert.match(plan.items[1].detail, /Nie wiemy/);
  assert.equal(plan.openMessages, 0);
});

test("nieudana zaplanowana wiadomość trafia na listę raz", () => {
  const plan = buildTodayPlan({ now,
    cases: [{ ...baseCase, id: "f2", sender: "Kasia", reply_status: "failed", received_at: hoursAgo(5) }],
    scheduled: [
      { id: "m1", status: "failed", case_id: null, recipient: "jan@example.com", updated_at: hoursAgo(1) },
      { id: "m2", status: "failed", case_id: "f2", recipient: "kasia@example.com", updated_at: hoursAgo(1) },
      { id: "m3", status: "scheduled", case_id: null, recipient: "x@example.com", updated_at: hoursAgo(1) },
    ] });
  assert.deepEqual(plan.items.map(item => item.key), ["case:f2", "scheduled:m1"]);
  assert.equal(plan.items[1].kind, "scheduled_failed");
  assert.equal(plan.items[1].href, "/inbox");
});

test("sprawy starsze niż tydzień to jedna pozycja na końcu, a nie stałe miejsca na górze", () => {
  const plan = buildTodayPlan({ now, cases: [
    { ...baseCase, id: "old1", sender: "Stary 1", reply_status: "suggested", received_at: hoursAgo(24 * 8) },
    { ...baseCase, id: "old2", sender: "Stary 2", last_error_code: "ai_missing_knowledge", received_at: hoursAgo(24 * 10) },
    { ...baseCase, id: "new1", sender: "Nowy", reply_status: "suggested", received_at: hoursAgo(3) },
  ], posts: [{ id: "p1", status: "pending_approval", platform: "facebook", body: "Post", updated_at: hoursAgo(1) }] });
  assert.deepEqual(plan.items.map(item => item.key), ["case:new1", "post:p1", "cases:stale"]);
  const stale = plan.items[2];
  assert.equal(stale.kind, "stale_cases");
  assert.equal(stale.count, 2);
  assert.equal(stale.title, "2 starsze sprawy czekają ponad tydzień");
  assert.equal(stale.since, hoursAgo(24 * 10));
  assert.equal(stale.href, "/inbox");
});

test("świadome rozłączenie Facebooka to nie awaria; Outlook prowadzi do swojej karty", () => {
  const plan = buildTodayPlan({ now, integrations: [
    { provider: "meta", connection_status: "reauthorization_required", selected_meta_page_id: null, connected_at: hoursAgo(100) },
    { provider: "microsoft_outlook", connection_status: "error", connected_at: hoursAgo(100) },
  ] });
  assert.deepEqual(plan.items.map(item => item.key), ["reconnect:microsoft_outlook"]);
  assert.equal(plan.items[0].href, "/integrations#outlook");
  const expired = buildTodayPlan({ now, integrations: [{ provider: "meta", connection_status: "reauthorization_required", selected_meta_page_id: "123", connected_at: hoursAgo(100) }] });
  assert.equal(expired.items[0]?.key, "reconnect:meta");
});

test("komentarze prowadzą do zakładki komentarzy", () => {
  const plan = buildTodayPlan({ now,
    cases: [{ ...baseCase, id: "k1", channel: "facebook_comments", sender: "Fan", reply_status: "suggested", received_at: hoursAgo(1) }] });
  assert.equal(plan.items.find(item => item.key === "case:k1").href, "/social?tab=comments");
});

test("kilka wiadomości od jednej osoby to jedna sprawa na liście i w liczniku", () => {
  const chat = (id, hours, extra) => ({ ...baseCase, id, channel: "messenger", sender: "7712345678901234", received_at: hoursAgo(hours), ...extra });
  const mail = (id, hours, extra) => ({ ...baseCase, id, sender: "Anna Nowak <anna@example.com>", received_at: hoursAgo(hours), ...extra });
  const plan = buildTodayPlan({ now, cases: [
    mail("a1", 30, { subject: "Wycena", reply_status: "suggested" }), mail("a2", 2, { subject: "Re: Wycena", reply_status: "suggested" }),
    mail("b1", 3, { subject: "Reklamacja", status: "owner_decision" }),
  ] });
  assert.deepEqual(plan.items.map(item => item.href), ["/inbox?case=b1", "/inbox?case=a2"]);
  assert.equal(countWaitingMessages([chat("m1", 3), chat("m2", 2.9), chat("m3", 2.8)]), 1);
  // Rozmowa z pilną wiadomością jest już na liście, więc nie liczymy jej drugi raz.
  assert.equal(countWaitingMessages([chat("m1", 3), chat("m2", 2, { priority: 90 })]), 0);
});

test("licznik czekających wiadomości liczy osobną listę; filtr SQL ma te same warunki co lista", () => {
  const waiting = [
    { ...baseCase, sender: "Piotr" }, { ...baseCase, sender: "Ewa" },
    { ...baseCase, sender: "no-reply@sklep.pl" }, { ...baseCase, sender: "Szkic", reply_status: "suggested" },
  ];
  assert.equal(countWaitingMessages(waiting), 2);
  assert.equal(buildTodayPlan({ now, cases: [], waiting }).openMessages, 2);
  assert.equal(isActionableCase({ ...baseCase, sender: "A", reply_status: "approved", priority: 99 }), false);
  for (const part of ["last_error_code.eq.ai_missing_knowledge", "reply_status.in.(suggested,failed,unknown)", "status.eq.owner_decision", "priority.gte.80"]) {
    assert.ok(ACTIONABLE_CASES_FILTER.split(",").join(",").includes(part), part);
  }
});
