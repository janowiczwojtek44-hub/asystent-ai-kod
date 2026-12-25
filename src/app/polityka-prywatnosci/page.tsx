import type { Metadata } from "next";
import LegalPage from "@/app/legal-page";
import { LEGAL } from "@/lib/legal";

export const metadata: Metadata = { title: "Polityka prywatności" };

export default function PrivacyPage() {
  return <LegalPage title="Polityka prywatności" since={LEGAL.dataEffectiveDate}>
    <h2>1. Administrator danych</h2>
    <p>Administratorem danych osobowych użytkowników konta (osób zakładających konto i logujących się do Usługi) jest {LEGAL.companyName}, {LEGAL.address}{LEGAL.nip ? `, NIP ${LEGAL.nip}` : `, ${LEGAL.legalForm}`}. Kontakt w sprawach danych: {LEGAL.email}.</p>
    <p>Dane klientów naszych Klientów (np. nadawców wiadomości e-mail, autorów komentarzy, osób rezerwujących terminy) przetwarzamy wyłącznie w imieniu Klienta, jako podmiot przetwarzający, na podstawie <a href="/umowa-powierzenia">umowy powierzenia</a>. Administratorem tych danych jest Klient.</p>
    <p>Rezerwujesz termin w firmie, która korzysta z Usługi? Administratorem Twoich danych jest ta firma. Do niej kieruj prośby o wgląd, poprawienie albo usunięcie danych.</p>

    <h2>2. Jakie dane i w jakim celu</h2>
    <ul>
      <li><b>Konto:</b> adres e-mail, hasło (przechowywane wyłącznie w postaci zabezpieczonej przez dostawcę uwierzytelniania), dane firmy podane w profilu — w celu świadczenia Usługi (art. 6 ust. 1 lit. b RODO).</li>
      <li><b>Rozliczenia:</b> dane do rachunku — w celu wypełnienia obowiązków podatkowych (art. 6 ust. 1 lit. c RODO).</li>
      <li><b>Dane z połączonych kont:</b> wiadomości e-mail, wiadomości i komentarze z Facebooka i Instagrama, wydarzenia kalendarza — wyłącznie w zakresie potrzebnym do funkcji, które Klient włączył (segregowanie, przygotowanie i wysyłanie odpowiedzi, planowanie).</li>
      <li><b>Kalendarz, klienci i rezerwacje online:</b> imię, telefon, e-mail, adres, terminy i historia wizyt lub pobytów, kwota zaliczki i informacja o jej wpłaceniu, notatki i zgody na wiadomości — by prowadzić kalendarz Klienta, przyjmować rezerwacje oraz wysyłać potwierdzenia i przypomnienia z jego poczty. Z kalendarza do modelu AI trafiają tylko wolne terminy i oferta firmy (usługi, opisy i ceny), nigdy lista klientów ani ich wizyty.</li>
      <li><b>Oferta i dane do wpłat:</b> zdjęcia, opisy i ceny pokazujemy każdemu, kto otworzy stronę rezerwacji Klienta. Numer konta i numer telefonu do BLIK-a widzi tylko osoba, która zarezerwowała termin z zaliczką. Wpłaty idą prosto na konto Klienta, a my w nich nie pośredniczymy. Ze zdjęć usuwamy zapisaną w pliku lokalizację, zanim trafią na serwer.</li>
      <li><b>Link do profilu na Facebooku:</b> podany przy prośbie o dostęp do połączenia Facebooka — wyłącznie po to, by dodać tę osobę jako testera aplikacji w Meta i nadać jej dostęp (art. 6 ust. 1 lit. b RODO).</li>
      <li><b>Dane techniczne:</b> dzienniki błędów i użycia AI (bez treści wiadomości) — w celu zapewnienia bezpieczeństwa i rozliczania limitów (art. 6 ust. 1 lit. f RODO).</li>
    </ul>

    <h2>3. Dane z kont Google</h2>
    <p>Usługa łączy się z Gmailem i Kalendarzem Google tylko po wyraźnej zgodzie użytkownika, który może ją w każdej chwili cofnąć w ustawieniach konta Google lub w zakładce Integracje. Dane z Google API wykorzystujemy wyłącznie do funkcji widocznych dla użytkownika: odczytu i segregowania wiadomości, przygotowania i wysyłania odpowiedzi zatwierdzonych przez użytkownika lub objętych włączonym przez niego trybem automatycznym, oraz odczytu i tworzenia wydarzeń w kalendarzu.</p>
    <p>Korzystanie z informacji otrzymanych z Google API i ich przekazywanie innym aplikacjom jest zgodne z <a href="https://developers.google.com/terms/api-services-user-data-policy" target="_blank" rel="noreferrer">Zasadami dotyczącymi danych użytkownika w usługach Google API</a>, w tym z wymogami ograniczonego użycia (Limited Use). Nie sprzedajemy tych danych, nie używamy ich do reklam ani do trenowania ogólnych modeli AI. Treść wiadomości jest przekazywana do modelu AI wybranego przez Klienta wyłącznie w celu przygotowania odpowiedzi lub kategorii dla tego Klienta.</p>

    <h2>4. Odbiorcy danych</h2>
    <ul>
      <li>Supabase (baza danych i uwierzytelnianie, serwery w UE — Frankfurt),</li>
      <li>Cloudflare (hosting aplikacji),</li>
      <li>dostawca modeli AI wybrany przez Klienta (np. OpenRouter i operatorzy modeli) — tylko treści niezbędne do wykonania zadania AI,</li>
      <li>Google, Meta, Microsoft lub dostawca poczty — w zakresie integracji połączonych przez Klienta.</li>
    </ul>
    <p>Część tych podmiotów może przetwarzać dane poza Europejskim Obszarem Gospodarczym; odbywa się to na podstawie standardowych klauzul umownych Komisji Europejskiej lub decyzji stwierdzającej odpowiedni stopień ochrony.</p>

    <h2>5. Bezpieczeństwo</h2>
    <p>Tokeny dostępowe do połączonych kont, hasła skrzynek IMAP i klucze API są szyfrowane po stronie serwera (AES-256-GCM). Dane każdej firmy są oddzielone od danych innych Klientów.</p>

    <h2>6. Okres przechowywania</h2>
    <p>Dane konta przechowujemy przez czas korzystania z Usługi i do 30 dni po jej zakończeniu, a dane rozliczeniowe — przez okres wymagany przepisami podatkowymi. Po odłączeniu integracji usuwamy zapisane tokeny dostępowe.</p>

    <h2>7. Twoje prawa</h2>
    <p>Masz prawo dostępu do danych, ich sprostowania, usunięcia, ograniczenia przetwarzania, przenoszenia, sprzeciwu oraz skargi do Prezesa Urzędu Ochrony Danych Osobowych. Wnioski kieruj na {LEGAL.email}.</p>

    <h2>8. Pliki cookie</h2>
    <p>Używamy wyłącznie niezbędnych plików cookie i pamięci przeglądarki do utrzymania sesji logowania oraz zapamiętania motywu i niedokończonych formularzy. Nie używamy cookie reklamowych ani analitycznych firm trzecich.</p>
  </LegalPage>;
}
