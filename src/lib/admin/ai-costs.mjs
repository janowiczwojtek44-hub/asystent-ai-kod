// Koszt AI w panelu administratora: kwoty w dolarach widzi tylko administrator, klient zna samą liczbę odpowiedzi.
import { dayKey, formatDay } from "../booking/time.mjs";
import { pluralPl } from "../plural-pl.mjs";

const count = value => Math.round(Number(value) || 0).toLocaleString("pl-PL");
export const usd = value => `${(Number(value) || 0).toLocaleString("pl-PL", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USD`;

/** Na czym firma pisze: plan, próba, własny klucz albo nic. */
export function planLabel(firm) {
  if (firm.source === "trial") return firm.endsAt ? `Okres próbny do ${formatDay(dayKey(new Date(firm.endsAt)), "date")}` : "Okres próbny";
  return firm.source === "platform" ? firm.plan : firm.source === "manual" ? "Dostęp włączony ręcznie, na własnym kluczu firmy" : "Bez planu";
}
/** „1,20 z 3,00 USD, 320 z 800 odpowiedzi”. Bez budżetu zostaje sama liczba zapytań. */
export function usageLabel(firm) {
  const failed = firm.failed > 0 ? `, ${count(firm.failed)} ${pluralPl(firm.failed, ["błąd", "błędy", "błędów"])}` : "";
  return firm.budgetUsd > 0 ? `${usd(firm.spentUsd)} z ${usd(firm.budgetUsd)}, ok. ${count(Math.min(firm.used, firm.limit))} z ${count(firm.limit)} odpowiedzi${failed}`
    : `${count(firm.requests)} ${pluralPl(firm.requests, ["zapytanie", "zapytania", "zapytań"])}${failed}`;
}
