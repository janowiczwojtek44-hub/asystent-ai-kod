// E-mail na trzy dni przed końcem próby: to samo zdanie, które potem widać na ekranie. Szablon, bez AI.
import { writtenSentence } from "../ai/allowance-view.mjs";
import { dayKey, formatDay } from "../booking/time.mjs";
import { APP_NOTICE } from "../inbox/automated.mjs";

/** Raz na godzinę, w dzień. Baza sprawdza porę jeszcze raz, ale w pozostałe minuty nie ma po co jej pytać. */
export const isReminderTime = now => now.getUTCMinutes() === 20;

export function trialEndingEmail(trial, { waiting = 0, plansUrl = "" } = {}) {
  const until = formatDay(dayKey(new Date(trial.ends_at)), "date"), name = String(trial.business || "").trim();
  return {
    subject: `Okres próbny kończy się ${until}`,
    body: [
      `Dzień dobry! Okres próbny${name ? ` w firmie ${name}` : ""} kończy się ${until}.`,
      writtenSentence({ written: Number(trial.written) || 0, waiting }),
      "Potem niczego nie usuniemy. Wiadomości od klientów będą przychodzić jeszcze przez 30 dni, tylko asystent przestanie odpisywać.",
      plansUrl && `Żeby odpisywał dalej bez przerwy, zamów plan: ${plansUrl}`,
      APP_NOTICE,
    ].filter(Boolean).join("\n\n"),
  };
}
