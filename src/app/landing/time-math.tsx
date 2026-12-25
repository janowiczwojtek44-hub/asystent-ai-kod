"use client";

import { useState } from "react";
import { formatDuration, monthlyTimeBack, TIME_BACK } from "@/lib/time-saved";

const WORK_DAYS = 22;
const SLIDERS = [
  { key: "messages", label: "Wiadomości od klientów dziennie", max: 60 },
  { key: "visits", label: "Wizyty w tygodniu", max: 120 },
  { key: "posts", label: "Posty w tygodniu", max: 7 },
] as const;
const days = (value: number) => (value % 10 >= 2 && value % 10 <= 4 && (value < 10 || value > 20) ? "dni" : value === 1 ? "dzień" : "dni");

/** Licznik godzin. Minuty są te same co w statystykach aplikacji, więc obietnicę da się potem sprawdzić. */
export default function TimeMath() {
  const [values, setValues] = useState({ messages: 12, visits: 25, posts: 2 }), result = monthlyTimeBack(values), hours = Math.round(result.total / 60), full = result.total / 480, whole = Math.floor(full);
  return <div className="tm">
    <div className="tm-in">{SLIDERS.map(item => <label key={item.key}><span>{item.label}<b>{values[item.key]}</b></span>
      <input type="range" min={0} max={item.max} value={values[item.key]} style={{ "--fill": `${values[item.key] / item.max * 100}%` } as React.CSSProperties} onChange={event => setValues({ ...values, [item.key]: Number(event.target.value) })} /></label>)}</div>
    <div className="tm-out">
      <p className="tm-sum" aria-live="polite"><b>{hours} godz.</b><span>miesięcznie{full >= 0.75 ? `, czyli około ${Math.round(full)} ${days(Math.round(full))} pracy po osiem godzin` : ""}</span></p>
      <div className="tm-days" aria-hidden="true">{Array.from({ length: WORK_DAYS }, (_, index) => <i key={index}><u style={{ width: `${index < whole ? 100 : index === whole ? (full - whole) * 100 : 0}%` }} /></i>)}</div>
      <p className="tm-key">Miesiąc to 22 dni robocze. Jasne wracają do Ciebie.</p>
      <details><summary>Jak to liczymy</summary><ul>{TIME_BACK.map(item => <li key={item.key}><span>{item.label}: {item.minutes} min <small>{item.hint}</small></span><b>{formatDuration(Math.round(result[item.key]))}</b></li>)}</ul>
        <p>Zakładamy, że asystent obsługuje każdą z tych spraw. Po miesiącu porównasz to ze swoimi statystykami w aplikacji.</p></details>
    </div>
  </div>;
}
