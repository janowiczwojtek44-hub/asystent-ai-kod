"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Segmented } from "@/app/ui/sheet";
import QrCode from "@/app/ui/qr-code";
import { moodScene } from "@/app/calendar/share-card";
import { skyGradient } from "@/lib/ui/sky.mjs";

type Kind = "plakat" | "karteczki";
type Props = { name: string; address: string; phone: string; url: string; logo: string; stays: boolean; day: string };

/** Plakat na ścianę i karteczki do rozdania. Wszystko powstaje w przeglądarce, a do pliku PDF zapisuje je okno drukowania. */
export default function PosterStudio({ name, address, phone, url, logo, stays, day }: Props) {
  const [kind, setKind] = useState<Kind>("plakat"), [light, setLight] = useState(false), [fit, setFit] = useState(0.6), stage = useRef<HTMLDivElement>(null);
  const [title, setTitle] = useState(stays ? "Zarezerwuj pobyt, kiedy Ci wygodnie. Nawet o północy." : "Zapisz się, kiedy Ci wygodnie. Nawet o północy."), [note, setNote] = useState(stays ? "Wolne pokoje i ceny zobaczysz od razu, bez dzwonienia." : "Wolne terminy zobaczysz od razu, bez dzwonienia.");
  const link = url.replace(/^https?:\/\//, ""), night = moodScene(day, "night");
  // Podgląd kartki A4 (794 px przy 96 dpi) dopasowany do szerokości okna.
  useEffect(() => {
    const node = stage.current;
    if (!node) return;
    const watcher = new ResizeObserver(([entry]) => setFit(Math.min(1, entry.contentRect.width / 794)));
    watcher.observe(node);
    return () => watcher.disconnect();
  }, []);
  return <main className="poster-page">
    <div className="poster-tools">
      <Link className="text-link" href="/calendar">Wróć do kalendarza</Link>
      <h1>Kod QR do Twojej strony rezerwacji</h1>
      <p>{stays ? "Powieś plakat w recepcji, na drzwiach albo w oknie. Karteczki dawaj przy wyjeździe: gość od razu wie, gdzie zarezerwować następny pobyt." : "Powieś plakat przy kasie, na drzwiach albo w oknie. Karteczki dawaj po wizycie: klient od razu wie, gdzie zapisać się następnym razem."}</p>
      <Segmented label="Co wydrukować" value={kind} onChange={setKind} options={[{ value: "plakat", label: "Plakat A4" }, { value: "karteczki", label: "10 karteczek" }]} />
      {kind === "plakat" && <>
        <label className="ui-field"><span>Hasło</span><textarea rows={2} maxLength={90} value={title} onChange={event => setTitle(event.target.value)} /></label>
        <label className="ui-field"><span>Dopisek</span><input maxLength={90} value={note} onChange={event => setNote(event.target.value)} /></label>
        <label className="poster-check"><input type="checkbox" checked={light} onChange={event => setLight(event.target.checked)} />Oszczędzaj tusz (białe tło)</label>
      </>}
      <button type="button" className="primary-button" onClick={() => window.print()}>Drukuj albo zapisz PDF</button>
      <p className="ui-hint">Chcesz plik? W oknie drukowania jako drukarkę wybierz „Zapisz jako PDF”. Po zmianie adresu strony rezerwacji wydrukuj kod jeszcze raz.</p>
    </div>
    <div className="poster-stage" ref={stage}><div className="poster-fit" style={{ "--fit": fit } as CSSProperties}>
      {kind === "plakat" ? <section className={`poster ${light ? "is-light" : ""}`} aria-label="Podgląd plakatu">
        <div className="poster-sky" style={{ "--sky-top": night.top, "--sky-mid": night.mid, "--sky-low": night.low } as CSSProperties}>
          {!light && <i className="poster-stars" aria-hidden="true" />}<i className="poster-moon" aria-hidden="true" />
          <h2>{title}</h2><p>{note}</p>
        </div>
        <div className="poster-main">
          <QrCode className="poster-qr" text={url} label={`Kod QR prowadzący do ${link}`} />
          <ol><li><strong>Włącz aparat</strong>w telefonie i skieruj go na kod.</li><li><strong>Wybierz {stays ? "daty" : "termin"}</strong>spośród wolnych.</li><li><strong>Gotowe.</strong>{stays ? "Szczegóły pobytu znajdziesz pod swoim linkiem." : "Termin zmienisz lub odwołasz jednym kliknięciem."}</li></ol>
        </div>
        {/* eslint-disable-next-line @next/next/no-img-element -- mały plik podawany przez aplikację */}
        <footer>{logo && <img src={logo} alt="" />}<strong>{name}</strong><span>{[address, phone].filter(Boolean).join(", ")}</span><span>{link}</span></footer>
      </section>
        : <section className="poster poster-cards" aria-label="Podgląd karteczek">{Array.from({ length: 10 }, (_, index) => <div key={index} className="poster-card">
          <i style={{ background: skyGradient(day) }} aria-hidden="true" />
          <div><strong>{name}</strong>{stays ? <p>Zapraszamy ponownie. Wolne daty sprawdzisz tutaj:</p> : <p className="poster-when">Następny termin<span /><span /></p>}<small>{phone}</small><small className="poster-link">{link}</small></div>
          <QrCode text={url} label="" />
        </div>)}</section>}
    </div></div>
  </main>;
}
