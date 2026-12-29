"use client";

import AppIcon from "@/app/app-icon";

/** Gotowe style razem z odpowiedzią na to samo pytanie, żeby od razu było słychać różnicę. */
const PRESETS = [
  { label: "Przyjaźnie", value: "Przyjaźnie i naturalnie. Pisz prostym językiem, zwracaj się bezpośrednio do klienta i używaj emoji oszczędnie.", reply: "Cześć! W piątek mamy jeszcze wolne o 15:00 🙂 Zapisać Cię na tę godzinę?" },
  { label: "Profesjonalnie", value: "Profesjonalnie i konkretnie. Zachowuj uprzejmy ton, unikaj przesadnych obietnic i dbaj o przejrzystość.", reply: "Dzień dobry, dziękujemy za wiadomość. W piątek dostępny jest termin o godzinie 15:00. Czy mamy go dla Państwa zarezerwować?" },
  { label: "Ekspercko", value: "Rzeczowo i ekspercko. Wyjaśniaj korzyści prostym językiem, bez żargonu i bez niepotwierdzonych twierdzeń.", reply: "Dzień dobry. W piątek wolna jest godzina 15:00. Wizyta trwa około 45 minut, więc spokojnie zdążymy wszystko omówić. Czy ta pora odpowiada?" },
  { label: "Zwięźle", value: "Krótko i na temat. Używaj prostych zdań, skup się na najważniejszej informacji i unikaj zbędnych ozdobników.", reply: "Dzień dobry, w piątek wolne o 15:00. Rezerwujemy?" },
];
/** Szkice AI, które właściciel poprawił przed wysłaniem. Z nich asystent bierze styl. */
export type StyleEdits = { count: number; latest: Array<{ id: string; ai: string; sent: string }> };
const NEUTRAL = "Dzień dobry, w piątek mamy wolny termin o 15:00. Czy ta godzina odpowiada?";

/** Jak asystent ma pisać: po lewej wskazówki, po prawej przykład rozmowy. Po zapisaniu wracamy do tej samej części (#styl). */
export default function StylePane({ value, onChange, edits }: { value: string; onChange: (value: string) => void; edits: StyleEdits }) {
  const preset = PRESETS.find(item => item.value === value), own = Boolean(value.trim()) && !preset;
  return <section className="ws-card style-studio" id="styl" aria-labelledby="style-title">
    <form action="/style/save#styl" method="post">
      <header><h2 id="style-title">Jak pisze asystent</h2><p>Wybierz gotowy styl albo opisz własny. Obowiązuje w odpowiedziach, komentarzach i postach.</p></header>
      <div className="ws-chips style-presets" role="group" aria-label="Gotowe style">
        {PRESETS.map(item => <button type="button" key={item.label} className={value === item.value ? "active" : ""} aria-pressed={value === item.value} onClick={() => onChange(item.value)}>{item.label}</button>)}
      </div>
      <div className="style-form">
        <div className="style-form-label"><label htmlFor="communication_style">Wskazówki dla asystenta</label><span className="field-hint">{value.length}/2000</span></div>
        <textarea id="communication_style" name="communication_style" rows={5} maxLength={2000} value={value} onChange={event => onChange(event.target.value)} placeholder="Np. Pisz ciepło i konkretnie. Nie używaj wykrzykników. Zawsze podawaj klientowi jasny następny krok." />
      </div>
      <div className="style-save"><button className="primary-button" type="submit">Zapisz styl</button><span>Asystent zacznie tak pisać od razu po zapisaniu.</span></div>
    </form>
    <figure className="style-sample" aria-live="polite">
      <p className="style-bubble">Dzień dobry, macie wolny termin w piątek?</p>
      <p key={preset?.label || (own ? "own" : "neutral")} className={`style-bubble is-reply${own ? " is-own" : ""}`}>{own ? "Ta odpowiedź powstanie według Twoich wskazówek. Zobaczysz ją w Skrzynce przy następnej wiadomości." : preset?.reply || NEUTRAL}</p>
      <figcaption><AppIcon name="magicpen" size={16} />{own ? "Własny styl" : `Przykład: ${preset ? preset.label.toLowerCase() : "bez ustawionego stylu"}`}</figcaption>
    </figure>
    {edits.count > 0 ? <details className="style-edits">
      <summary><AppIcon name="arrow-down-01" size={18} />Uczy się też z Twoich poprawek ({edits.count})</summary>
      <p>Gdy zmienisz szkic przed wysłaniem, asystent zapamięta, jak piszesz. Imiona, kwoty i terminy klientów zostają ukryte.</p>
      <ol>{edits.latest.map(edit => <li key={edit.id}><p className="style-bubble"><b>Szkic AI</b>{edit.ai}</p><p className="style-bubble is-reply"><b>Wysłane przez Ciebie</b>{edit.sent}</p></li>)}</ol>
    </details> : <p className="style-edits">Popraw szkic odpowiedzi w Skrzynce przed wysłaniem, a asystent zapamięta, jak piszesz.</p>}
  </section>;
}
