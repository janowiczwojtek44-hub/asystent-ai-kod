import Link from "next/link";
import BrandMark from "@/app/brand-mark";
import { helpMailto, SUPPORT_EMAIL } from "@/lib/support-contact";
import BrandName from "@/app/brand-name";

/** Ekran, gdy danych nie da się wczytać. Powód techniczny zostaje w logach serwera, tu mówimy, co zrobić. */
export default function DataError({ message, title = "Nie udało się wczytać danych", signOut = false }: { message: string; title?: string; signOut?: boolean }) {
  return <main className="config-screen"><section className="config-card auth-card">
    <Link className="brand centered" href="/"><BrandMark /><BrandName /></Link>
    <h1>{title}</h1>
    <p>{message}</p>
    <div className="config-actions">
      <a className="primary-button" href="">Spróbuj ponownie</a>
      {signOut ? <form action="/auth/signout" method="post"><button className="secondary-button" type="submit">Wyloguj się</button></form> : <Link className="secondary-button" href="/">Wróć do Startu</Link>}
    </div>
    <small>Pomoc: <a className="text-link" href={helpMailto()}>{SUPPORT_EMAIL}</a></small>
  </section></main>;
}
