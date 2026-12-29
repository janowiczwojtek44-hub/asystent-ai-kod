import { agreedLabel, effectRow, type TradeEffect } from "@/lib/booking/deposit-effect.mjs";
import { tradeByKey } from "@/lib/trades/presets.mjs";

/** Zbiorczo dla każdej branży: ile firm się zgodziło i czy zaliczka zmniejsza nieobecności. null: nie udało się pobrać. */
export default function AdminDepositEffect({ rows }: { rows: TradeEffect[] | null }) {
  return <section className="admin-audit" id="deposit-effect"><div className="section-heading"><div><div className="eyebrow">Zbiorczo, za zgodą firm</div><h2>Zaliczki a nieobecności</h2></div></div>
    {!rows ? <p>Nie udało się pobrać wyniku. Odśwież stronę.</p> : !rows.length ? <p>Żadna firma nie włączyła jeszcze wspólnej statystyki. Włącza się ją w kalendarzu, w zakładce Rezerwacje online.</p>
      : <div className="admin-audit-list">{rows.map(row => <article key={row.trade}><div><strong>{tradeByKey(row.trade).name}</strong><small>{agreedLabel(row.agreed)}</small></div><span>{effectRow(row)}</span></article>)}</div>}
    <p>Wynik pojawia się od 5 firm po każdej stronie. Pilnuje tego baza, więc także tutaj nie widać liczb pojedynczej firmy.</p>
  </section>;
}
