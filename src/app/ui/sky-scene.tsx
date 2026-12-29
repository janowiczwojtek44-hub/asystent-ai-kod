import type { CSSProperties, ReactNode } from "react";
import { skyScene } from "@/lib/ui/sky.mjs";

/** Wysokość spłaszczona potęgą: zimowe słońce (15° w południe) też świeci wyraźnie nad horyzontem, a nie zza niego. */
const lift = (altitude: number) => Math.round(Math.sign(altitude) * (Math.min(62, Math.abs(altitude)) / 62) ** 0.6 * 1000) / 1000;
const place = ({ x, altitude }: { x: number; altitude: number }): CSSProperties => ({ left: `${Math.round((6 + x * 88) * 10) / 10}%`, bottom: `calc(19px + (100% - 46px) * ${lift(altitude)})` });

/** Niebo o wybranej godzinie. Słońce i księżyc stoją tam, gdzie naprawdę byłyby nad środkiem Polski. */
export default function SkyScene({ day, minutes, className = "", children }: { day: string; minutes: number; className?: string; children?: ReactNode }) {
  const sky = skyScene(day, minutes);
  return <div className={`sky ${className}`} style={{ "--sky-top": sky.top, "--sky-mid": sky.mid, "--sky-low": sky.low } as CSSProperties}>
    <div className="sky-view" aria-hidden="true"><i className="sky-stars" style={{ opacity: sky.stars }} /><i className="sky-sun" style={place(sky.sun)} /><i className="sky-moon" style={place(sky.moon)} /></div><i className="sky-ground" aria-hidden="true" />
    {children}
  </div>;
}
