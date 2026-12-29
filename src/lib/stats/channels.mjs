// „Instagram przyniósł Ci 4200 zł”: odbyte wizyty z bazy pogrupowane tak, jak właściciel myśli o swoich kanałach.
import { channelOrigin } from "../booking/origin.mjs";

/** Nazwa i to, co z nią zrobić w zdaniu. */
const NAMES = {
  instagram: ["Instagram", "przyniósł Ci"], facebook: ["Facebook", "przyniósł Ci"], whatsapp: ["WhatsApp", "przyniósł Ci"], email: ["E-mail", "przyniósł Ci"], google: ["Google", "przyniosło Ci"],
  plakat: ["Plakat z kodem QR", "przyniósł Ci"], powrot: ["Zaproszenia do powrotu", "przyniosły Ci"], asystent: ["Asystenci AI klientów", "przynieśli Ci"],
  online: ["Strona rezerwacji", ""], manual: ["Dodane ręcznie", ""],
};

/**
 * Wiersze z bazy → { key, label, brought, visits, revenueGr, known } od najwyższej kwoty.
 * known: wiemy, skąd klient przyszedł. Pozostałe (sama strona rezerwacji, wizyty dopisane ręcznie) są zawsze na końcu.
 */
export function moneyByChannel(rows) {
  const groups = new Map();
  for (const row of rows || []) {
    const key = channelOrigin(row.channel) || (Object.hasOwn(NAMES, row.channel) ? row.channel : "manual");
    const group = groups.get(key) || { key, label: NAMES[key][0], brought: NAMES[key][1], visits: 0, revenueGr: 0, known: Boolean(NAMES[key][1]) };
    group.visits += Number(row.visits) || 0; group.revenueGr += Number(row.revenue_gr) || 0;
    groups.set(key, group);
  }
  return [...groups.values()].filter(group => group.visits > 0).sort((left, right) => Number(right.known) - Number(left.known) || right.revenueGr - left.revenueGr || right.visits - left.visits || left.label.localeCompare(right.label, "pl"));
}
