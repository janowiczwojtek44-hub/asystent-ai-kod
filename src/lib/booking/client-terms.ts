// Zdania, które klient czyta na stronie rezerwacji, a jego asystent AI dostaje z serwera MCP.
// Jedno źródło, żeby obie drogi mówiły to samo.
import { BRAND } from "@/lib/brand.mjs";
import { pluralPl } from "@/lib/plural-pl.mjs";

/** Do kiedy klient sam zmieni albo odwoła termin: „najpóźniej 1 dzień wcześniej”. */
export const changeDeadline = (hours: number) => hours === 0 ? "do ostatniej chwili"
  : hours % 24 === 0 ? `najpóźniej ${hours / 24} ${pluralPl(hours / 24, ["dzień", "dni", "dni"])} wcześniej` : `najpóźniej ${hours} ${pluralPl(hours, ["godzinę", "godziny", "godzin"])} wcześniej`;

/** Adres, który klient dodaje w swoim asystencie AI jako łącznik (MCP). Jeden dla wszystkich firm. */
export const assistantAddress = (bookingUrl: string) => bookingUrl.replace(/\/r\/[^/]*$/, "/api/mcp");

/** Kto i po co przetwarza dane z rezerwacji. extra: zdanie potrzebne tylko w jednym z miejsc. */
export const privacyNote = ({ name, address }: { name: string; address: string }, extra = "") =>
  `Administratorem danych jest ${name}${address ? `, ${address}` : ""}. Użyje ich do umówienia i przypomnienia terminu oraz kontaktu w jego sprawie. ${extra ? `${extra} ` : ""}Możesz poprosić o wgląd, poprawienie albo usunięcie danych i złożyć skargę do Prezesa UODO. Rezerwacje obsługuje technicznie aplikacja ${BRAND}, która przetwarza dane na zlecenie firmy.`;
