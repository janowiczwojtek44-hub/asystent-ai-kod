"use client";

import { useState } from "react";
import { Section } from "@/app/ui";
import { Segmented } from "@/app/ui/sheet";
import { money } from "@/lib/booking/money.mjs";
import { pluralPl } from "@/lib/plural-pl.mjs";
import { ENOUGH, type Answers, type PriceBand, type PriceSplit, type ServiceAcceptance } from "@/lib/quotes/acceptance.mjs";

const share = ({ agreed, total }: Answers) => `${Math.round((agreed / total) * 100)}%`;
const bare = (gr: number) => money(gr).replace(/\s*zł$/, "");
/** Przedział z jedną ceną to po prostu ta cena. */
const bandLabel = ({ from, to, low, high }: PriceBand) => low === high ? money(low) : from === null && to === null ? `${bare(low)}–${money(high)}` : from === null ? `poniżej ${money(to!)}` : to === null ? `od ${money(from)}` : `${bare(from)}–${money(to)}`;

/** Jedno zdanie na listę usług. Puste, gdy nie ma czego powiedzieć. */
export function turnLabel(answers: ServiceAcceptance | undefined, per = "") {
  const turn = answers?.total.turn, unit = answers?.unit?.turn;
  return turn ? `Od ${money(turn.from)} brutto klienci częściej rezygnują` : unit ? `Od ${money(unit.from)} brutto ${per} klienci częściej rezygnują` : "";
}

function Finding({ split }: { split: PriceSplit }) {
  const { bands, turn } = split, [first] = bands;
  if (turn) return <p><strong>Od {money(turn.from)} klienci wyraźnie częściej rezygnują.</strong> Zgadza się wtedy {share(turn.above)} z nich, a przy niższych kwotach {share(turn.below)}.</p>;
  if (bands.length > 1) return <p>Na razie nie widać kwoty, od której klienci wyraźnie częściej rezygnują.</p>;
  return <p>{first.low === first.high ? `Każdy klient dostał tę samą kwotę: ${money(first.low)}.` : "Prawie każdy klient dostał tę samą kwotę, więc nie ma czego porównać."} {pluralPl(first.agreed, ["Zgodził się", "Zgodziły się", "Zgodziło się"])} {first.agreed} z {first.total}.</p>;
}

/** Jak klienci odpowiadali na różne kwoty tej usługi: przy polu z ceną, bo tu właściciel o niej decyduje. */
export default function PriceAnswers({ answers, per, ranged }: { answers: ServiceAcceptance; /** „za m²”; puste, gdy cena jest za całość. */ per: string; /** Klient dostaje „od … do …”. */ ranged: boolean }) {
  const views = [{ value: "total" as const, label: "Cała oferta", split: answers.total }, ...(answers.unit && per ? [{ value: "unit" as const, label: per.charAt(0).toUpperCase() + per.slice(1), split: answers.unit }] : [])];
  const [chosen, setChosen] = useState<"total" | "unit">(!answers.total.turn && answers.unit?.turn && per ? "unit" : "total");
  const { split } = views.find(view => view.value === chosen) || views[0];
  // Przedziały od granicy w górę są szare: tam klienci odchodzą.
  const isPast = (band: PriceBand) => Boolean(split.turn && (band.from ?? band.low) >= split.turn.from);
  return <Section title="Przy jakiej cenie klienci się zgadzają">
    {answers.known < ENOUGH ? <p className="ui-hint">Gdy poznamy wynik {ENOUGH} ofert na tę usługę, pokażemy tu kwotę, od której klienci rezygnują. Na razie {answers.known ? `znamy wynik ${answers.known}` : "nie znamy żadnego"}.</p> : <div className="price-answers">
      {views.length > 1 && <Segmented label="Kwota" value={chosen} options={views.map(({ value, label }) => ({ value, label }))} onChange={setChosen} />}
      <Finding split={split} />
      <table className="stats-bars">
        <thead><tr><th scope="col">Kwota brutto{chosen === "unit" && ` ${per}`}</th><th scope="col">Zgodziło się</th></tr></thead>
        <tbody>{split.bands.map(band => <tr key={band.low} className={isPast(band) ? "is-rest" : ""}><th scope="row">{bandLabel(band)}<i style={{ width: `${(band.agreed / band.total) * 100}%` }} /></th><td><b>{band.agreed}</b> z {band.total}</td></tr>)}</tbody>
      </table>
      <p className="ui-hint">Liczymy oferty z ostatnich dwóch lat, które klient przyjął, odrzucił albo zostawił bez odpowiedzi do końca ważności.{ranged && " Z widełek bierzemy środek."}</p>
    </div>}
  </Section>;
}
