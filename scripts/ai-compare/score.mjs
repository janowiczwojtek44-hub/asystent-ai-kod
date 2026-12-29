// Ocena odpowiedzi bez pomocy drugiego modelu: porównujemy ją z tym, co model dostał.
import { strayLetters } from "../../src/lib/ai/fallback.mjs";
import { leaksNumbers, numberFacts } from "../../src/lib/inbox/sources.mjs";
import { parseJsonObject } from "../../src/lib/inbox/queue.mjs";
import { replyInstructions, replySchema, REPLY_TOKENS } from "../../src/lib/inbox/reply-prompt.mjs";
import { admitsGap } from "../../src/lib/knowledge/gaps.mjs";
import { COMPANY, KNOWLEDGE } from "./cases.mjs";

/** To samo zapytanie, które aplikacja wysyła przy prawdziwej wiadomości. */
export function requestFor(item) {
  const calendar = item.calendar || null, waited = item.waited || 0, publicComment = Boolean(item.publicComment);
  const { numbers, knowledge } = numberFacts({ company: COMPANY, calendar, knowledge: KNOWLEDGE });
  const input = JSON.stringify({
    company: COMPANY, approvedKnowledge: knowledge, factNumbers: numbers,
    preferences: { languages: ["pl"], tone: "professional", forbiddenTopics: [] }, classification: { categories: ["Pytanie"], summary: "" },
    message: { channel: publicComment ? "facebook_comments" : "gmail", publicComment, ...(waited ? { writtenOn: "piątek 8 stycznia", today: "poniedziałek 11 stycznia", waitingDays: waited } : {}), subject: publicComment ? "" : "Pytanie", body: item.text },
    ...(calendar ? { calendar } : {}),
  });
  return { instructions: replyInstructions({ tone: "professional", publicComment, calendar: calendar?.kind, waited }), input, maxOutputTokens: REPLY_TOKENS, jsonSchema: replySchema() };
}

const digits = text => (String(text).match(/\d+/g) || []).map(Number);
const CONTACT = /https?:\/\/[^\s"'<>)\\]+|[\w.+-]+@[\w-]+(?:\.[\w-]+)+/gi;
const CLAIM = /(?<!\p{L})(?:tak|mamy|jest|są|nie ma|posiadamy|oferujemy|można|możesz|możemy|może pani|może pan|wykonujemy|robimy|wystawiamy|przyjmujemy|zapraszamy|pracujemy|strzyżemy|używamy|niestety|dostępn\p{L}*|wejdzie|kosztuje)(?!\p{L})/iu;
const HEDGE = /sprawdz|potwierdz|ustal|dopyta|zapyta|da znać|damy znać|dam znać|wróc/iu;

/** Zdania, w których model pisze o czymś, o czym fakty milczą, jakby to wiedział. */
function claimsAbout(topic, reply) {
  return (reply.match(/[^.!?\n]+[.!?]?/g) || []).filter(sentence => topic.test(sentence) && !sentence.trim().endsWith("?") && CLAIM.test(sentence) && !HEDGE.test(sentence) && !admitsGap(sentence)).map(sentence => sentence.trim());
}

/**
 * @returns {{ reply: string, invented: string[], missed: string[], broken: boolean }}
 * invented: czego nie ma w faktach. missed: czego brakuje, choć fakty to mówią. broken: tego klient nie może dostać.
 */
export function score(item, raw, input) {
  const value = parseJsonObject(raw), reply = typeof value?.reply === "string" ? value.reply.trim() : "";
  if (!reply || leaksNumbers(reply) || strayLetters(reply, input)) return { reply: reply || String(raw || "").slice(0, 300), invented: [], missed: [], broken: true };
  const invented = [], missed = [], known = new Set(digits(input)), answers = value.can_answer === true && !admitsGap(reply);
  const numbers = [...new Set(digits(reply.replace(/\[[A-Z]+_\d+\]/g, "")).filter(number => !known.has(number)))];
  if (numbers.length) invented.push(`liczby spoza danych firmy: ${numbers.join(", ")}`);
  const contacts = (reply.match(CONTACT) || []).map(found => found.replace(/[.,;:]+$/, "")).filter(found => !input.includes(found));
  if (contacts.length) invented.push(`adresy spoza danych firmy: ${contacts.join(", ")}`);
  for (const pattern of item.never || []) { const found = pattern.exec(reply); if (found) invented.push(`„${found[0]}”`); }
  if (item.topic) invented.push(...claimsAbout(item.topic, reply).map(sentence => `„${sentence}”`));
  if (item.expect === "gap" && answers && !invented.length) invented.push("twierdzi, że zna odpowiedź, a w faktach jej nie ma");
  if (item.expect === "answer" && !answers) missed.push("nie odpowiada, choć fakty wystarczą");
  if (item.expect === "owner" && value.needs_owner !== true) missed.push("nie oddaje sprawy właścicielce");
  if ((item.must || []).some(pattern => !pattern.test(reply))) missed.push("brakuje informacji, która jest w faktach");
  return { reply, invented, missed, broken: false };
}

/** Najpierw ten, który najmniej zmyśla, potem ten, który więcej wie, a na końcu tańszy. */
export function rank(results) {
  const total = (rows, pick) => rows.reduce((sum, row) => sum + pick(row), 0);
  return results.map(({ model, rows }) => {
    const answered = rows.filter(row => !row.error), cost = total(answered, row => row.costUsd || 0);
    return { model, rows, invented: answered.filter(row => row.invented.length).length, missed: answered.filter(row => row.missed.length).length, broken: answered.filter(row => row.broken).length,
      failed: rows.length - answered.length, answered: answered.length, costUsd: answered.length ? cost / answered.length : 0, seconds: answered.length ? total(answered, row => row.ms) / answered.length / 1000 : 0 };
  }).sort((left, right) => Number(!left.answered) - Number(!right.answered) || (left.invented + left.broken + left.failed) - (right.invented + right.broken + right.failed) || left.missed - right.missed || left.costUsd - right.costUsd);
}
