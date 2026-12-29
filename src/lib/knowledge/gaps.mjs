// Pytania klientów, na które asystent nie znał odpowiedzi. Ta sama sprawa opisana innymi słowami („cennik strzyżenia”, „ile kosztuje strzyżenie”)
// ma być jednym pytaniem z licznikiem. Bez AI: porównujemy rdzenie słów.

export const QUESTION_LIMIT = 200;
/** Krótka nazwa pytania: jedna linia, bez kropki na końcu, ucięta na całym słowie. */
export function gapQuestion(text) {
  const clean = String(text ?? "").replace(/\s+/g, " ").trim().replace(/[\s.,;:]+$/, "");
  return clean.length <= QUESTION_LIMIT ? clean : `${clean.slice(0, QUESTION_LIMIT - 1).replace(/\s+\S*$/, "")}…`;
}

/** O co ktoś pyta: słowa, które znaczą to samo. „Cena” przy strzyżeniu i „cena” przy koloryzacji to jednak dwa różne pytania. */
const TOPICS = [["cena", /^(?:cen(?:a|y|ę|ie|ą|nik)|koszt|stawk|opłat|kwot)/], ["termin", /^(?:termin|dostępno|wolne$|wolny|kiedy)/], ["godziny", /^(?:godzin|otwarc|otwart|czynn)/], ["płatność", /^(?:płac|zapłac|płatn|kart[aąęy]$|blik|przelew|gotówk)/]];
/** Dwa słowa na to samo. */
const SAME = [[/^bon(?:u|em|y|ów|ami)?$/, "voucher"]];
const SKIP = new Set(`a akceptujecie akceptujesz albo ale aż bez brak brakuje brakująca być był czego czy dane dla do dokładna dokładne dokładny dotyczące dotyczy firma firmie firmy gdy gdzie i ich iem ile info informacja informacje informacji informację
 jak jaka jaki jakie jakiej jakich jego jej jest jeśli kiedy klient klienta klientce klientka klientki klientów konkretna konkretne konkretny która które którego których który lub ma mają mogę możemy można możliwość możliwości na nie o od ofercie oferta oferty oraz po pod
 podczas potwierdzenie przed przez przy przyjmuje przyjmujecie przyjmujesz przyjmują obok pytanie się są szczegóły szczegółowe ta tak te tego temat ten to trzeba tym u usłudze usługa usługę usługi usług w wiedzy bazie bazy we wykonanie z za zakres ze że`.split(/\s+/));

/** Tak AI wypełnia pole, gdy niczego nie brakuje: „brak”, „niepotrzebne”, „nie dotyczy”. */
const NOTHING = new Set("n nic niczego potrzeba potrzebna potrzebne potrzebny niepotrzebna niepotrzebne niepotrzebny trzeba zbędne żadna żadne żadnej żadnych none nothing null undefined wszystko wiadomo jasne".split(" "));
/** Czy tekst nazywa coś konkretnego, o co można zapytać właściciela. */
export const namesSomething = text => (String(text ?? "").toLocaleLowerCase("pl").match(/\p{L}+/gu) || []).some(word => !SKIP.has(word) && !NOTHING.has(word));

/**
 * Czy odpowiedź sama przyznaje, że czegoś nie wie, albo obiecuje, że ktoś to sprawdzi. Modele potrafią uznać taką za pełną.
 * Bez wiedzy właściciela nie może wyjść, bo nikt by niczego nie sprawdził.
 */
/** Post o tym, o co pytają klienci. Firma mogła jeszcze nie podać odpowiedzi, a psia łapka przy pytaniu o psa to też odpowiedź. */
export const QUESTION_POST_RULE = "Odpowiadaj na pytania klientów tylko faktami z company i approvedKnowledge. Gdy odpowiedzi tam nie ma, nie zgaduj i niczego nie sugeruj, także emotikonami i hashtagami. Nie pisz wtedy o innych zaletach firmy ani o tym, że brakuje informacji: napisz tylko, że klienci o to pytają, i zaproś do wiadomości przed wizytą.";

const GAP = [
  // „Nie mamy informacji”, „właściciel nie podał, czy…”, „nie mogę tego potwierdzić”, „w opisie nie ma wzmianki”.
  "(?:nie (?:mam|mamy|ma|podał|podała|podano|podaliśmy|posiadam|posiadamy|znalazłem|znalazłam)|brak|brakuje)(?:\\s+\\p{L}+){0,3}\\s+(?:informacji|wiedzy|wzmianki|wspomnienia)",
  "nie (?:wiem|wiemy|jestem pew\\p{L}+|jesteśmy pewni|mogę(?:\\s+\\p{L}+){0,2}\\s+potwierdzić|możemy(?:\\s+\\p{L}+){0,2}\\s+potwierdzić)",
  "(?:informacjach|opisie|danych|bazie)(?:\\s+\\p{L}+){0,2}\\s+nie ma",
  // „Damy znać”, „odezwiemy się”, „oddzwonię”: ktoś w firmie musi o tym wiedzieć.
  "da(?:m|my)(?:\\s+\\p{L}+){0,2}\\s+znać", "(?:odezw|skontaktuj)(?:ę|emy|iemy)\\s+się", "się(?:\\s+\\p{L}+){0,3}\\s+(?:odezw|skontaktuj)(?:ę|emy|iemy)", "oddzwoni(?:ę|my)", "wróc(?:ę|imy) z (?:odpowiedzią|informacją)",
  // „Sprawdzimy to”, „dopytam, czy…”. „Na miejscu sprawdzimy usterkę” to zwykła usługa.
  "(?:sprawdz(?:ę|imy)|dopyta(?:m|my)|upewni(?:ę|my) się|ustal(?:ę|imy)|potwierdz(?:ę|imy))(?:\\s+to|,?\\s+czy|[^.!?\\n]{0,60}\\s+i\\s+(?:odpis|odpowie|napisz|zadzwoni|poinformuj)\\p{L}*)", "zajm(?:ę|iemy) się (?:tym|tą|tę|pytaniem|sprawą)",
  "właściciel(?:ka)?(?!\\p{L})[^.!?\\n]{0,80}(?<!\\p{L})(?:zajmie|odpowie|skontaktuje|odezwie|odpisze|rozpatrzy|zdecyduje)", "(?:zajmie|odpowie|skontaktuje|odezwie|odpisze|rozpatrzy|zdecyduje)(?!\\p{L})[^.!?\\n]{0,60}(?<!\\p{L})właściciel(?:ka)?",
  "(?:don['’]?t|do not) have (?:\\w+ ){0,3}information", "(?:we|i)(?:['’]ll| will) (?:check|find out|confirm|get back)",
].map(pattern => new RegExp(`(?<!\\p{L})(?:${pattern})(?!\\p{L})`, "iu"));
export const admitsGap = reply => GAP.some(pattern => pattern.test(String(reply || "")));

function meaning(question) {
  // „Ile zapłacę za strzyżenie” to pytanie o cenę, a nie o to, czym można płacić.
  const topics = new Set(), subject = [], price = /(?:^|\s)ile\s+(?:kosztuj|płac|zapłac|wynosi)/i.test(question);
  if (price) topics.add("cena");
  for (const word of String(question || "").toLocaleLowerCase("pl").match(/\p{L}+/gu) || []) {
    const topic = TOPICS.find(([, pattern]) => pattern.test(word));
    if (topic) { if (!price || topic[0] !== "płatność") topics.add(topic[0]); }
    else if (word.length > 2 && !SKIP.has(word)) subject.push(SAME.find(([pattern]) => pattern.test(word))?.[1] || word);
  }
  return { topics, subject: [...new Set(subject)] };
}
/** To samo słowo w innej odmianie: „strzyżenia” i „strzyżenie”, „męskiego” i „męskie”. */
function sameWord(left, right) {
  const shorter = Math.min(left.length, right.length), longer = Math.max(left.length, right.length);
  let common = 0;
  while (common < shorter && left[common] === right[common]) common++;
  return common >= Math.max(3, shorter - 3) && common >= longer * 0.6;
}

export function sameQuestion(left, right) {
  const a = meaning(left), b = meaning(right);
  if (a.topics.size || b.topics.size ? ![...a.topics].some(topic => b.topics.has(topic)) : false) return false;
  // Godziny to zawsze to samo pytanie, nawet gdy ktoś dopisał „w niedzielę”.
  if (a.topics.has("godziny") && b.topics.has("godziny")) return true;
  if (!a.subject.length || !b.subject.length) return a.subject.length === b.subject.length && (a.topics.size > 0 || gapQuestion(left).toLocaleLowerCase("pl") === gapQuestion(right).toLocaleLowerCase("pl"));
  const shared = a.subject.filter(word => b.subject.some(other => sameWord(word, other))).length;
  return 2 * shared / (a.subject.length + b.subject.length) >= 0.66;
}

/**
 * Pytania pogrupowane od najczęstszego: { ids, question, count, lastAt, caseId, status }. Grupa czeka, dopóki czeka choć jedno pytanie.
 * Kilka wierszy z jednej wiadomości to jedno pytanie, a nazwą grupy zostaje najkrótsze sformułowanie.
 */
export function groupGaps(rows) {
  const groups = [];
  for (const row of [...rows].sort((left, right) => String(right.created_at).localeCompare(String(left.created_at)))) {
    let group = groups.find(item => sameQuestion(item.first, row.question));
    if (!group) groups.push(group = { first: row.question, question: row.question, ids: [], cases: new Set(), lastAt: row.created_at, caseId: row.case_id || null, states: new Set() });
    group.ids.push(row.id);
    group.cases.add(row.case_id || row.id);
    group.caseId ||= row.case_id || null;
    group.states.add(row.status);
    if (row.question.length < group.question.length) group.question = row.question;
  }
  return groups.map(({ ids, question, cases, lastAt, caseId, states }) => ({ ids, question: question[0].toLocaleUpperCase("pl") + question.slice(1), count: cases.size, lastAt, caseId, caseIds: [...cases].filter(id => !ids.includes(id)), status: ["open", "answered", "dismissed"].find(state => states.has(state)) || "open" }))
    .sort((left, right) => right.count - left.count || String(right.lastAt).localeCompare(String(left.lastAt)));
}
