/** Gotowy schemat wiedzy dla pytań, na które AI nie znało odpowiedzi. */
export const PREFILL_KEY = "knowledge-prefill:v1";
const FIELDS = ["Odpowiedź dla klienta", "Cena (jeśli dotyczy)", "Czas lub termin", "Warunki i wyjątki", "Co klient ma zrobić dalej"];
const KNOWN_SCOPES = new Set(["gmail", "other_email", "imap_email", "messenger", "instagram_dm", "facebook_comments", "instagram_comments"]);

const oneLine = (value, max) => String(value || "").replace(/\s+/g, " ").trim().slice(0, max);

/** Builds a draft for the knowledge form: title, fill-in template, scopes and trigger. */
export function knowledgeTemplate({ topic = "", reason = "", channel = "" } = {}) {
  const title = oneLine(topic || reason, 160) || "Odpowiedź na częste pytanie klienta";
  return {
    title,
    content: FIELDS.map(field => `${field}: `).join("\n"),
    appliesTo: KNOWN_SCOPES.has(channel) ? ["general", channel] : ["general"],
    appliesWhen: oneLine(`gdy klient pyta: ${title}`, 500),
  };
}

/** Removes template lines the owner left empty so the AI never reads blanks. */
export function cleanTemplateContent(content) {
  const lines = String(content || "").split("\n");
  return lines.filter(line => {
    const field = FIELDS.find(name => line.trimStart().startsWith(`${name}:`));
    if (!field) return true;
    const value = line.trim().slice(field.length + 1).trim();
    return value !== "" && !/^[.…_-]+$/.test(value);
  }).join("\n").trim();
}
