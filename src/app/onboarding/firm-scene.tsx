import type { CSSProperties } from "react";
import { Shop, Skyline } from "@/app/landing/street";
import type { HoursRow } from "@/lib/booking/slots.mjs";
import { mainHours } from "@/lib/company/first-steps.mjs";
import { tradeByKey } from "@/lib/trades/presets.mjs";

const share = (minutes: number) => `${(minutes / 1440) * 100}%`;

/** Twoja firma nocą: szyld z nazwą, budynek branży i doba, w której asystent zostaje po zamknięciu. Rośnie razem z formularzem. */
export default function FirmScene({ name, trade, hours, open, sky }: { name: string; trade: string | null; hours: HoursRow[]; open: boolean; sky: CSSProperties }) {
  const main = mainHours(hours), shown = name.trim(), known = trade && trade !== "inna";
  return <aside className="first-scene" style={sky} aria-hidden="true"><i className="ds-stars" />
    <p className={`first-sign ${shown ? "" : "is-empty"}`}><b>{shown || "Twoja firma"}</b>{known && <span>{tradeByKey(trade).name}</span>}</p>
    <div className="first-ground"><Skyline /><span className={`ds-shop is-on ${open ? "is-open" : ""}`}><Shop trade={trade || "inna"} letter={known ? undefined : shown.slice(0, 1).toUpperCase()} /></span></div>
    <div className="first-day">
      <p><span>Ty</span><i><i style={main ? { left: share(main.from), width: share(main.to - main.from) } : { width: 0 }} /></i><b>{main ? `${main.days} ${main.time}`.trim() : "wolne"}</b></p>
      <p className="is-ai"><span>Asystent</span><i><i style={{ left: 0, width: "100%" }} /></i><b>całą dobę</b></p>
    </div></aside>;
}
