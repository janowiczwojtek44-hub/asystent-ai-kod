import "@/app/landing/landing.css";
import type { CSSProperties, ReactNode } from "react";
import { Shop, Skyline } from "@/app/landing/street";
import { STREET } from "@/lib/trades/stories.mjs";
import { deepSky } from "@/lib/ui/sky.mjs";
import { tidy } from "@/lib/ui/typo.mjs";

/** Kolory głębokiej nocy: koniec strony głównej, brak strony i przerwa techniczna. */
const night = deepSky("2026-05-20", 1410);
export const NIGHT = { "--sky-top": night.top, "--sky-deep": night.deep, "--sky-mid": night.mid, "--sky-low": night.low, "--stars": 1, "--dark": 1 } as CSSProperties;

/** Śpiąca ulica. U wybranej firmy świeci jedno okno. */
export const NightStreet = ({ shops = STREET, chosen }: { shops?: string[]; chosen: string }) => <div className="site-night" aria-hidden="true"><Skyline /><div className="ds-street">{shops.map(key => <span key={key} className={`ds-shop ${key === chosen ? "is-on" : ""}`}><Shop trade={key} /></span>)}</div></div>;

/** Pełny ekran z jednym komunikatem: 404 i przerwa techniczna. */
export default function NightScreen({ title, text, children }: { title: string; text: string; children: ReactNode }) {
  return <main className="site-last is-screen" style={NIGHT}><i className="ds-stars" aria-hidden="true" />
    <div className="site-in"><h1>{tidy(title)}</h1><p>{tidy(text)}</p><div className="ds-cta">{children}</div></div>
    <NightStreet chosen="fryzjer" /></main>;
}
