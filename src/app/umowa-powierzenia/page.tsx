import type { Metadata } from "next";
import LegalPage from "@/app/legal-page";
import { LEGAL } from "@/lib/legal";

export const metadata: Metadata = { title: "Umowa powierzenia danych" };

export default function DpaPage() {
  return <LegalPage title="Umowa powierzenia przetwarzania danych osobowych" since={LEGAL.dataEffectiveDate}>
    <p>Umowa zawierana jest między Klientem korzystającym z Usługi {LEGAL.serviceName} (dalej: „Administrator”) a {LEGAL.companyName}, {LEGAL.address}{LEGAL.nip ? `, NIP ${LEGAL.nip}` : `, ${LEGAL.legalForm}`} (dalej: „Procesor”), w chwili rozpoczęcia korzystania z płatnego planu, na podstawie art. 28 RODO.</p>
    <h2>§1. Przedmiot i cel</h2>
    <ol>
      <li>Administrator powierza Procesorowi przetwarzanie danych osobowych wyłącznie w celu świadczenia Usługi opisanej w <a href="/regulamin">Regulaminie</a>.</li>
      <li>Charakter przetwarzania: przechowywanie, odczyt, segregowanie, analiza przez model AI, przygotowywanie i wysyłanie odpowiedzi, prowadzenie kalendarza i listy klientów, przyjmowanie rezerwacji online, wysyłanie potwierdzeń i przypomnień, usuwanie.</li>
      <li>Kategorie osób: klienci, kontrahenci i inne osoby kontaktujące się z Administratorem przez połączone kanały (e-mail, Messenger, Instagram, WhatsApp, komentarze), osoby wpisane do listy klientów lub kalendarza, osoby rezerwujące terminy na stronie rezerwacji oraz pracownicy i współpracownicy Administratora wpisani do kalendarza.</li>
      <li>Rodzaje danych: imię i nazwisko lub nazwa użytkownika, adres e-mail, identyfikatory kont w serwisach społecznościowych, treść korespondencji i komentarzy oraz dane w niej zawarte, dane wydarzeń kalendarza, numer telefonu, adres (np. miejsca wykonania usługi), terminy, rodzaj i historia wizyt lub pobytów, kwota zaliczki i informacja o jej wpłaceniu, notatki Administratora, udzielone zgody na wiadomości oraz odpowiedzi na dodatkowe pytania, które Administrator doda do formularza rezerwacji (np. marka auta).</li>
      <li>Usługa nie jest przeznaczona do przetwarzania danych szczególnych kategorii z art. 9 RODO, w tym danych o zdrowiu. Administrator nie wpisuje ich do notatek ani nie pyta o nie w formularzu rezerwacji.</li>
      <li>Czas przetwarzania: przez okres korzystania z Usługi i do 30 dni po jego zakończeniu.</li>
    </ol>
    <h2>§2. Obowiązki Procesora</h2>
    <ol>
      <li>Procesor przetwarza dane wyłącznie na udokumentowane polecenie Administratora — za takie polecenie uważa się konfigurację Usługi dokonaną przez Administratora (np. włączenie segregowania lub automatycznych odpowiedzi).</li>
      <li>Procesor zapewnia, że osoby upoważnione do przetwarzania zobowiązały się do zachowania tajemnicy.</li>
      <li>Procesor stosuje środki techniczne i organizacyjne z art. 32 RODO, w tym: szyfrowanie tokenów i haseł integracji, separację danych poszczególnych Klientów, kontrolę dostępu, szyfrowane połączenia.</li>
      <li>Procesor pomaga Administratorowi w realizacji praw osób, których dane dotyczą, oraz w wypełnianiu obowiązków z art. 32–36 RODO.</li>
      <li>Procesor zgłasza Administratorowi naruszenie ochrony danych bez zbędnej zwłoki, nie później niż w ciągu 48 godzin od jego stwierdzenia.</li>
      <li>Po zakończeniu Usługi Procesor usuwa dane w terminie 30 dni, chyba że przepisy wymagają ich dalszego przechowywania; na prośbę Administratora przed usunięciem umożliwia ich eksport.</li>
      <li>Procesor udostępnia informacje niezbędne do wykazania spełnienia obowiązków i umożliwia audyt, po uprzednim uzgodnieniu terminu.</li>
    </ol>
    <h2>§3. Dalsze powierzenie</h2>
    <p>Administrator wyraża ogólną zgodę na korzystanie przez Procesora z podmiotów przetwarzających: Supabase Inc. (baza danych, serwery w UE — Frankfurt), Cloudflare Inc. (hosting) oraz dostawcy modeli AI (OpenRouter i operatorzy modeli albo dostawca, którego klucz API podał Administrator: OpenAI, Google lub Anthropic). Przed przekazaniem do dostawcy AI dane osobowe są pseudonimizowane. Przekazanie danych poza EOG odbywa się na podstawie standardowych klauzul umownych Komisji Europejskiej. Procesor informuje o zamiarze zmiany podprocesorów z 14-dniowym wyprzedzeniem; Administrator może zgłosić sprzeciw i wypowiedzieć Usługę.</p>
    <h2>§4. Postanowienia końcowe</h2>
    <p>Odpowiedzialność stron określa Regulamin i przepisy RODO. W sprawach nieuregulowanych stosuje się prawo polskie.</p>
  </LegalPage>;
}
