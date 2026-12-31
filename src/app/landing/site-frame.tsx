import Link from "next/link";
import type { ReactNode } from "react";
import BrandMark from "@/app/brand-mark";
import ThemeToggle from "@/app/theme-toggle";
import { tidy } from "@/lib/ui/typo.mjs";
import BrandName from "@/app/brand-name";
import { TRIAL_DAYS } from "@/lib/ai/allowance-view.mjs";

/** Nagłówek stron bez logowania. Leży na niebie, dlatego sam nie ma tła. */
export function SiteHeader({ signedIn = false }: { signedIn?: boolean }) {
  return <header className="site-in site-head">
    <Link className="site-brand" href="/"><BrandMark /><BrandName /></Link>
    <nav aria-label="Na tej stronie"><a href="#proba">Jak to działa</a><a href="#branze">Dla kogo</a><a href="#cennik">Cennik</a><a href="#pytania">Pytania</a></nav>
    <div className="site-tools"><ThemeToggle />{signedIn ? <Link className="site-login" href="/">Otwórz aplikację</Link> : <a className="site-login" href="#logowanie">Zaloguj się</a>}</div>
  </header>;
}

/** Hasło, zachęta i przycisk: to samo miejsce na stronie głównej i na stronach branż. */
export function Intro({ title, lead, call = "Zarezerwuj wizytę", price = "", children }: { title: string; lead: string; call?: string; price?: string; children?: ReactNode }) {
  return <><h1>{tidy(title)}</h1><p>{tidy(lead)}</p>
    <div className="ds-cta"><a className="site-go" href="#zaloz-konto">Wypróbuj {TRIAL_DAYS} dni za darmo</a><a href="#proba">{call} na próbę</a></div>
    <p className="ds-fine">Bez karty.{price && ` Potem od ${price} miesięcznie.`} Automat włączasz, kiedy chcesz.</p>{children}</>;
}
