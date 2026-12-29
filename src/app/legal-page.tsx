import Link from "next/link";
import { LEGAL } from "@/lib/legal";
import BrandMark from "@/app/brand-mark";
import BrandName from "@/app/brand-name";

/** Shared public layout for legal documents (no login required). */
export default function LegalPage({ title, since = LEGAL.effectiveDate, children }: { title: string; since?: string; children: React.ReactNode }) {
  return <main className="legal-page">
    <header className="legal-header">
      <Link className="brand" href="/"><BrandMark /><BrandName /></Link>
      <nav aria-label="Dokumenty"><Link href="/regulamin">Regulamin</Link><Link href="/polityka-prywatnosci">Polityka prywatności</Link><Link href="/umowa-powierzenia">Umowa powierzenia</Link><Link href="/bezpieczenstwo">Bezpieczeństwo</Link></nav>
    </header>
    <article className="legal-body">
      <h1>{title}</h1>
      <p className="legal-meta">Obowiązuje od {since}</p>
      {children}
    </article>
    <footer className="legal-footer">{LEGAL.companyName}, {LEGAL.address}, {LEGAL.nip ? `NIP ${LEGAL.nip}` : "działalność nierejestrowana"}, <a href={`mailto:${LEGAL.email}`}>{LEGAL.email}</a></footer>
  </main>;
}
