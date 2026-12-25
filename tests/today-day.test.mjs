import test from "node:test";
import assert from "node:assert/strict";
import { dayBars, daySummary, nextEvents, visitMatters, workSummary } from "../src/lib/today/day.mjs";
import { buildTodayPlan } from "../src/lib/today/plan.mjs";
import { atWarsaw } from "../src/lib/booking/time.mjs";
import { TRADES, wordsFor } from "../src/lib/trades/presets.mjs";

const DAY = "2026-12-22", NEXT = "2026-12-23";
const at = (day, hours, minutes = 0) => atWarsaw(day, hours * 60 + minutes);
let counter = 0;
const visit = (day, from, to, extra = {}) => ({
  id: `v${++counter}`, kind: "visit", status: "booked", title: "Strzyżenie", startsAt: at(day, from).toISOString(), endsAt: at(day, to).toISOString(), people: null,
  who: "Anna Nowak", address: "", resource: "Ania", tone: 0, hasEmail: false, remindable: true, ...extra,
});
const stay = (from, to, extra = {}) => ({ ...visit(from, 15, 16), kind: "stay", title: "Domek", resource: "Domek", people: 2, endsAt: at(to, 11).toISOString(), ...extra });
const settings = { trade: "fryzjer", mode: "visits", online: true, remindDay: true, remindSoon: false, checkin: "15:00:00", checkout: "11:00:00" };
const hours = { from: "09:00:00", to: "17:00:00" };
const day = (visits, extra = {}) => ({ settings, hours, rooms: 0, mailbox: true, visits, matters: [], earlier: 0, work: [], ...extra });
const words = wordsFor("fryzjer");
const asked = (extra = {}) => ({ gr: 30000, kind: "zaliczka", askedAt: at(DAY, 6).toISOString(), dueOn: "2026-12-26", sentAt: null, paidAt: null, settledAt: null, kept: false, ...extra });

test("zdanie o dniu zmienia się razem z godziną", () => {
  const visits = [visit(DAY, 9, 10), visit(DAY, 11, 12), visit(DAY, 15, 16), visit(NEXT, 10, 11), visit(NEXT, 12, 13)];
  assert.equal(daySummary(day(visits), at(DAY, 7), words), "Dziś 3 wizyty, pierwsza o 9:00.");
  assert.equal(daySummary(day(visits), at(DAY, 9, 30), words), "Dziś 3 wizyty, następna o 11:00.");
  assert.equal(daySummary(day(visits), at(DAY, 15, 30), words), "Dziś 3 wizyty. Ostatnia trwa do 16:00.");
  assert.equal(daySummary(day(visits), at(DAY, 19), words), "Na dziś koniec, 3 wizyty za Tobą. Jutro 2 wizyty, pierwsza o 10:00.");
  assert.equal(daySummary(day(visits.slice(0, 3)), at(DAY, 19), words), "Na dziś koniec, 3 wizyty za Tobą. Jutro nie masz wizyt.");
});

test("pusty i wolny dzień oraz jedna wizyta", () => {
  assert.equal(daySummary(day([]), at(DAY, 8), words), "Dziś nie masz wizyt.");
  assert.equal(daySummary(day([], { hours: null }), at(DAY, 8), words), "Dziś masz wolne.");
  assert.equal(daySummary(day([visit(NEXT, 9, 10)]), at(DAY, 8), words), "Dziś nie masz wizyt. Jutro jedna wizyta, o 9:00.");
  assert.equal(daySummary(day([visit(DAY, 14, 15)]), at(DAY, 8), words), "Dziś jedna wizyta, o 14:00.");
});

test("słowa branży odmieniają się poprawnie", () => {
  const visits = [visit(DAY, 9, 10), visit(DAY, 14, 15)];
  assert.equal(daySummary(day(visits), at(DAY, 8), wordsFor("remonty")), "Dziś 2 terminy, pierwszy o 9:00.");
  assert.equal(daySummary(day(visits.slice(0, 1)), at(DAY, 8), wordsFor("biuro")), "Dziś jedno spotkanie, o 9:00.");
  assert.equal(daySummary(day(visits), at(DAY, 14, 30), wordsFor("trener")), "Dziś 2 treningi. Ostatni trwa do 15:00.");
  for (const trade of TRADES) assert.doesNotMatch(daySummary(day(visits), at(DAY, 10), trade.words), /undefined|NaN/, trade.key);
});

test("zajęcia grupowe to jedna pozycja z liczbą osób", () => {
  const group = [1, 2, 3].map(() => visit(DAY, 18, 19, { title: "Joga", resource: "" }));
  assert.equal(daySummary(day([...group, visit(DAY, 9, 10)]), at(DAY, 8), wordsFor("trener")), "Dziś 2 treningi (4 os.), pierwszy o 9:00.");
  const next = nextEvents(group, at(DAY, 8));
  assert.equal(next.items.length, 1);
  assert.deepEqual([next.items[0].name, next.items[0].detail, next.items[0].href], ["Joga", "3 os.", `/calendar?dzien=${DAY}`]);
  assert.equal(dayBars(group, DAY).bars.length, 1);
});

test("noclegi: przyjazdy, wyjazdy i zajęte pokoje", () => {
  const visits = [stay("2026-12-20", DAY), stay(DAY, "2026-12-27", { who: "Rodzina Zielińskich", people: 4 }), stay("2026-12-21", "2026-12-24")];
  const overview = day(visits, { settings: { ...settings, mode: "stays", trade: "noclegi" }, rooms: 3 });
  assert.equal(daySummary(overview, at(DAY, 8), wordsFor("noclegi")), "Dziś 1 przyjazd i 1 wyjazd. Na tę noc zajęte 2 z 3 pokoi.");
  assert.deepEqual(nextEvents(visits, at(DAY, 8)).items.map(item => `${item.time} ${item.detail}`), ["11:00 wyjazd, Domek", "15:00 przyjazd, Domek, 4 os."]);
  const { bars, lanes } = dayBars(visits, DAY);
  assert.equal(lanes, 2, "wyjazd rano i przyjazd po południu mieszczą się w jednym rzędzie");
  assert.deepEqual(bars.map(bar => [bar.from, bar.to]).sort((a, b) => a[0] - b[0] || a[1] - b[1]), [[0, 660], [0, 1440], [900, 1440]]);
  assert.equal(daySummary(day([], { settings: { ...settings, mode: "stays" }, rooms: 1 }), at(DAY, 8), wordsFor("noclegi")), "Dziś bez przyjazdów i wyjazdów. Na tę noc wolne.");
});

test("najbliższe: trwająca wizyta mówi, do kiedy trwa; po dzisiejszych idą jutrzejsze", () => {
  const visits = [visit(DAY, 9, 11), visit(DAY, 12, 13, { status: "pending" }), visit(NEXT, 9, 10), visit(NEXT, 10, 11), visit(NEXT, 11, 12)];
  const next = nextEvents(visits, at(DAY, 10));
  assert.deepEqual(next.items.map(item => [item.time, item.until, item.note, item.tomorrow]), [["9:00", "11:00", "", false], ["12:00", "", "Do potwierdzenia", false], ["9:00", "", "", true], ["10:00", "", "", true]]);
  assert.equal(nextEvents([visit(DAY, 12, 13, { status: "pending", deposit: asked() })], at(DAY, 10)).items[0].note, "Czeka na zaliczkę");
  assert.equal(next.more, 1);
  assert.equal(nextEvents([visit(DAY, 9, 10, { kind: "block" })], at(DAY, 8)).items.length, 0, "wolne to nie wizyta");
});

test("praca asystenta: kropki co pół godziny i ile z tego poza godzinami pracy", () => {
  const work = [{ slot: 3, what: "booked", count: 4 }, { slot: 20, what: "drafted", count: 2 }, { slot: 20, what: "sorted", count: 12 }];
  const summary = workSummary(work, hours);
  assert.equal(summary.text, "Asystent dziś: 4 rezerwacje online, 2 szkice odpowiedzi i 12 posegregowanych wiadomości. Z tego 4 poza godzinami pracy.");
  assert.deepEqual(summary.dots, [{ at: 105, size: 2 }, { at: 615, size: 3 }]);
  assert.match(workSummary(work.slice(0, 1), hours).text, /Wszystko poza godzinami pracy\.$/);
  assert.match(workSummary(work.slice(0, 1), null).text, /A Ty masz wolne\.$/);
  assert.equal(workSummary([], hours).text, "");
});

const matter = (extra = {}) => ({ id: `m${++counter}`, kind: "visit", status: "booked", attention: "new", title: "Strzyżenie", startsAt: at("2026-12-28", 10).toISOString(), who: "Anna Nowak", since: at(DAY, 6).toISOString(), ...extra });

test("sprawy z kalendarza: do potwierdzenia, odwołane, przypomnienia, nowe", () => {
  const items = visitMatters(day([visit(NEXT, 9, 10), visit(NEXT, 10, 11, { hasEmail: true }), visit(DAY, 10, 11)], {
    earlier: 2, matters: [matter(), matter({ status: "pending" }), matter({ status: "cancelled", attention: "cancelled" }), matter({ attention: "moved" })],
  }), at(DAY, 8), words);
  assert.deepEqual(items.map(item => item.title), ["Potwierdź wizytę: Anna Nowak", "Odwołana wizyta: Anna Nowak", "Przypomnij SMS-em o jutrze: 1 osoba", "Przełożona wizyta: Anna Nowak", "Nowa rezerwacja online: Anna Nowak"]);
  assert.equal(items[1].detail, "Zwolnił się termin w poniedziałek, 28 grudnia o 10:00. 2 osoby chcą przyjść wcześniej.");
  assert.equal(items[1].action, "Zaproponuj");
  assert.equal(items[2].href, `/calendar?dzien=${NEXT}`);
});

test("bez skrzynki SMS-em przypominamy wszystkim; bez kalendarza nie ma spraw", () => {
  const visits = [visit(NEXT, 9, 10), visit(NEXT, 10, 11, { hasEmail: true }), visit(NEXT, 11, 12, { remindable: false })];
  assert.equal(visitMatters(day(visits, { mailbox: false }), at(DAY, 8), words)[0].count, 2);
  assert.equal(visitMatters(day(visits, { settings: { ...settings, remindDay: false } }), at(DAY, 8), words)[0].count, 2);
  assert.deepEqual(visitMatters(day(visits, { settings: null }), at(DAY, 8), words), []);
});

test("dużo naraz to jedna pozycja", () => {
  const items = visitMatters(day([], { matters: [...Array.from({ length: 4 }, () => matter({ status: "pending" })), ...Array.from({ length: 5 }, () => matter())] }), at(DAY, 8), words);
  assert.deepEqual(items.map(item => item.title), ["4 prośby o rezerwację czekają na Twoje „tak”", "5 nowych rezerwacji online"]);
});

test("zaliczki: najpierw to, co czeka na właściciela, a spokojne czekanie nie jest sprawą", () => {
  const pending = (deposit, extra = {}) => matter({ kind: "stay", title: "Domek", status: "pending", attention: null, deposit, ...extra }), plan = matters => visitMatters(day([], { matters }), at(DAY, 8), wordsFor("noclegi"));
  assert.deepEqual(plan([pending(asked())]), [], "klient ma jeszcze czas");
  const items = plan([
    pending(asked({ dueOn: "2026-12-20" })), pending(asked({ sentAt: at(DAY, 7).toISOString() }), { id: "3f2a91c4-5d6e-4f70-8a9b-0c1d2e3f4a5b" }),
    matter({ status: "cancelled", attention: null, deposit: asked({ paidAt: at(DAY, 6).toISOString() }) }),
  ]);
  assert.deepEqual(items.map(item => item.title), ["Sprawdź wpłatę: Anna Nowak", "Nie ma wpłaty: Anna Nowak", "Zwróć zaliczkę: Anna Nowak"]);
  assert.match(items[0].detail, /^Klient zgłosił przelew 300 zł\. W tytule jest kod [2-9A-HJ-NP-Z]{6}\.$/);
  assert.equal(items[1].detail, "Termin wpłaty 300 zł minął w niedzielę, 20 grudnia.");
  assert.equal(plan([matter({ status: "cancelled", attention: null, deposit: asked({ kind: "zadatek", paidAt: at(DAY, 6).toISOString() }) })])[0].title, "Rozlicz zadatek: Anna Nowak");
  const fresh = plan([pending(asked(), { attention: "new" })])[0];
  assert.equal(fresh.title, "Nowa rezerwacja online: Anna Nowak"); assert.match(fresh.detail, /Czeka na zaliczkę 300 zł do soboty, 26 grudnia\./); assert.equal(fresh.tone, "info");
  assert.match(plan([pending(asked({ askedAt: null, dueOn: null }))])[0].detail, /Potem poprosimy o zaliczkę 300 zł\./);
  const off = plan([matter({ kind: "stay", status: "cancelled", attention: "cancelled", deposit: asked({ paidAt: at(DAY, 6).toISOString() }) })]);
  assert.equal(off.length, 1, "jedna rezerwacja to jedna sprawa"); assert.match(off[0].detail, /Zaliczka 300 zł jest do rozliczenia\./);
  const many = plan([...Array.from({ length: 3 }, () => pending(asked({ sentAt: at(DAY, 7).toISOString() }))), pending(asked({ dueOn: "2026-12-20" }))]);
  assert.deepEqual(many.map(item => item.title), ["4 wpłaty czekają na Twój ruch"]); assert.equal(many[0].detail, "3 zgłoszone przelewy i 1 po terminie.");
});

test("rezerwacja zwolniona z braku wpłaty mówi, dlaczego przepadła", () => {
  const item = visitMatters(day([], { matters: [matter({ kind: "stay", status: "cancelled", attention: "cancelled", cancelledBy: "deadline", deposit: { gr: 30000, kind: "zaliczka", askedAt: at(DAY, 6).toISOString(), dueOn: "2026-12-20", sentAt: null, paidAt: null, settledAt: null, kept: false } })] }), at(DAY, 8), words)[0];
  assert.equal(item.title, "Nie było wpłaty: Anna Nowak");
  assert.match(item.detail, /^Termin .+ jest znowu wolny\.$/);
});

test("sprawy z kalendarza układają się z resztą listy, a nieudany e-mail prowadzi do wizyty", () => {
  const now = at(DAY, 8), since = new Date(now.getTime() - 3600000).toISOString();
  const plan = buildTodayPlan({
    now, visits: visitMatters(day([], { matters: [matter(), matter({ status: "pending", id: "p1" })] }), now, words),
    scheduled: [{ id: "s1", kind: "visit", visit_id: "v9", status: "failed", recipient: "anna@example.com", updated_at: since }],
  });
  assert.deepEqual(plan.items.map(item => item.kind), ["scheduled_failed", "visit_pending", "visit_new"]);
  assert.equal(plan.items[0].href, "/calendar?wizyta=v9");
  assert.ok(plan.items.every(item => !("rank" in item)));
});
