import type { Metadata } from "next";
import LegalPage from "@/app/legal-page";
import { LEGAL } from "@/lib/legal";

export const metadata: Metadata = { title: "Bezpieczeństwo danych", description: `Jak ${LEGAL.serviceName} chroni dane klientów: anonimizacja przed AI, przechowywanie w UE, szyfrowanie.` };

export default function SecurityPage() {
  return <LegalPage title="Bezpieczeństwo danych" since={LEGAL.dataEffectiveDate}>
    <p>Krótko i konkretnie: co dzieje się z wiadomościami Twoich klientów, gdy korzystasz z {LEGAL.serviceName}.</p>

    <h2>Czy dane są anonimizowane przed wysłaniem do AI?</h2>
    <p><strong>Tak, zawsze.</strong> Zanim treść wiadomości, e-maila lub komentarza trafi do modelu AI, asystent na naszym serwerze zastępuje dane osobowe znacznikami:</p>
    <ul>
      <li>imiona i nazwiska, nadawcy oraz osób wymienionych w treści → <code>[OSOBA_1]</code>,</li>
      <li>adresy e-mail → <code>[EMAIL_1]</code>, numery telefonów → <code>[TELEFON_1]</code>,</li>
      <li>PESEL, NIP, numery dowodów i paszportów, kont bankowych (IBAN) i kart płatniczych,</li>
      <li>adresy z numerem domu i kody pocztowe.</li>
    </ul>
    <p>Adres nadawcy w ogóle nie jest wysyłany do AI. Model widzi tylko treść sprawy (np. „pytanie o termin w sobotę”). Prawdziwe dane są wstawiane z powrotem do szkicu odpowiedzi dopiero na naszym serwerze. Anonimizacja działa automatycznie — nie trzeba jej włączać.</p>
    <p>Z kalendarza do AI trafiają tylko wolne terminy i Twoja oferta: usługi, opisy i ceny. Listy Twoich klientów ani ich wizyt model nie widzi.</p>
    <p>Uczciwie: rozpoznawanie działa na wzorcach, więc nietypowo zapisane dane (np. rzadkie nazwisko innej osoby wspomniane w treści) mogą zostać pominięte. Dlatego wiadomości z płatnościami, reklamacjami i zaliczkami nigdy nie dostają automatycznej odpowiedzi — zawsze trafiają do Ciebie.</p>

    <h2>Czy dane opuszczają EOG?</h2>
    <ul>
      <li><strong>Baza danych: nie.</strong> Wiadomości, klienci i wizyty, baza wiedzy, ustawienia i zaszyfrowane klucze są przechowywane w UE (Frankfurt, Niemcy).</li>
      <li><strong>Model AI: tak, ale tylko zanonimizowana treść.</strong> Zapytania do AI przetwarza OpenRouter i operatorzy modeli, którzy nie zapisują treści i nie uczą na niej modeli. Jeśli podasz własny klucz, robi to OpenAI, Google lub Anthropic na warunkach Twojego konta. Ich serwery działają zwykle poza UE, głównie w USA. Trafia do nich wyłącznie <em>zanonimizowana</em> treść sprawy, na podstawie standardowych klauzul umownych UE.</li>
      <li><strong>Hosting aplikacji:</strong> Cloudflare (globalna sieć; zapytania z Polski obsługują serwery w Europie). Ruch jest szyfrowany (HTTPS/TLS).</li>
    </ul>

    <h2>Jak jeszcze chronimy dane?</h2>
    <ul>
      <li>Tokeny Google/Meta, hasła skrzynek IMAP i klucze API są szyfrowane algorytmem AES-256-GCM, osobnym kluczem dla każdej firmy.</li>
      <li>Każda firma widzi wyłącznie swoje dane — separację wymusza baza danych (Row Level Security), nie tylko aplikacja.</li>
      <li>Gdy poprawiasz szkice AI, uczy się z nich tylko Twój asystent. Przykłady przechodzą tę samą anonimizację co wiadomości, a inne firmy ich nie zobaczą.</li>
      <li>Statystyki całej branży są dobrowolne i zbiorcze: od 5 firm w grupie, bez nazw firm i danych klientów (szczegóły w <a href="/umowa-powierzenia#statystyka">umowie powierzenia</a>).</li>
      <li>AI nie wykonuje poleceń zawartych w wiadomościach klientów (ochrona przed „prompt injection”).</li>
      <li>Automatyczne odpowiedzi są ograniczone: maks. 1 na rozmowę na dobę, nigdy do automatów (no-reply) i nigdy w sprawach pieniędzy czy reklamacji.</li>
      <li>Asystent nie korzysta z płatnych modeli bez Twojej wyraźnej zgody.</li>
      <li>Po zakończeniu współpracy dane są usuwane w ciągu 30 dni (szczegóły w <a href="/umowa-powierzenia">umowie powierzenia</a>).</li>
    </ul>

    <h2>Kto jest administratorem danych?</h2>
    <p>Administratorem danych Twoich klientów jesteś Ty. My jesteśmy podmiotem przetwarzającym na podstawie <a href="/umowa-powierzenia">umowy powierzenia (art. 28 RODO)</a>. Pytania o bezpieczeństwo: <a href={`mailto:${LEGAL.email}`}>{LEGAL.email}</a>.</p>
  </LegalPage>;
}
