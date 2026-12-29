import type { Metadata } from "next";
import LegalPage from "@/app/legal-page";
import { LEGAL } from "@/lib/legal";

export const metadata: Metadata = { title: "Umowa powierzenia danych" };

export default function DpaPage() {
  return <LegalPage title="Umowa powierzenia przetwarzania danych osobowych" since={LEGAL.dataEffectiveDate}>
    <p>Umowa zawierana jest między Klientem korzystającym z Usługi {LEGAL.serviceName}, dawniej {LEGAL.formerName} (dalej: „Administrator”) a {LEGAL.companyName}, {LEGAL.address}{LEGAL.nip ? `, NIP ${LEGAL.nip}` : `, ${LEGAL.legalForm}`} (dalej: „Procesor”), w chwili rozpoczęcia korzystania z płatnego planu, na podstawie art. 28 RODO.</p>
    <h2>§1. Przedmiot i cel</h2>
    <ol>
      <li>Administrator powierza Procesorowi przetwarzanie danych osobowych wyłącznie w celu świadczenia Usługi opisanej w <a href="/regulamin">Regulaminie</a>.</li>
      <li>Charakter przetwarzania: przechowywanie, odczyt, segregowanie, analiza przez model AI, przygotowywanie i wysyłanie odpowiedzi, prowadzenie kalendarza i listy klientów, przyjmowanie rezerwacji online, wysyłanie potwierdzeń, przypomnień i propozycji wolnych terminów osobom, które o to poprosiły, wyszukiwanie w poczcie z ostatnich 30 dni osób, które nie dostały odpowiedzi, liczenie statystyk, usuwanie.</li>
      <li>Kategorie osób: klienci, kontrahenci i inne osoby kontaktujące się z Administratorem przez połączone kanały (e-mail, Messenger, Instagram, WhatsApp, komentarze), osoby wpisane do listy klientów lub kalendarza, osoby rezerwujące terminy na stronie rezerwacji albo przez swojego asystenta AI oraz pracownicy i współpracownicy Administratora wpisani do kalendarza.</li>
      <li>Rodzaje danych: imię i nazwisko lub nazwa użytkownika, adres e-mail, identyfikatory kont w serwisach społecznościowych, treść korespondencji i komentarzy oraz dane w niej zawarte, dane wydarzeń kalendarza, numer telefonu, adres (np. miejsca wykonania usługi), terminy, rodzaj i historia wizyt lub pobytów, źródło rezerwacji (np. link z Instagrama), kwota zaliczki i informacja o jej wpłaceniu, notatki Administratora, udzielone zgody na wiadomości oraz odpowiedzi na dodatkowe pytania, które Administrator doda do formularza rezerwacji (np. marka auta).</li>
      <li>Usługa nie jest przeznaczona do przetwarzania danych szczególnych kategorii z art. 9 RODO, w tym danych o zdrowiu. Administrator nie wpisuje ich do notatek ani nie pyta o nie w formularzu rezerwacji.</li>
      <li>Czas przetwarzania: przez okres korzystania z Usługi i do 30 dni po jego zakończeniu. W tych 30 dniach nadal odbieramy wiadomości z podłączonych skrzynek i kanałów, bez AI, chyba że Administrator to zatrzyma.</li>
    </ol>
    <h2>§2. Obowiązki Procesora</h2>
    <ol>
      <li>Procesor przetwarza dane wyłącznie na udokumentowane polecenie Administratora — za takie polecenie uważa się konfigurację Usługi dokonaną przez Administratora (np. włączenie segregowania, automatycznych odpowiedzi albo rezerwacji przez asystentów AI klientów).</li>
      <li>Procesor zapewnia, że osoby upoważnione do przetwarzania zobowiązały się do zachowania tajemnicy.</li>
      <li>Procesor stosuje środki techniczne i organizacyjne z art. 32 RODO, w tym: szyfrowanie tokenów i haseł integracji, separację danych poszczególnych Klientów, kontrolę dostępu, szyfrowane połączenia.</li>
      <li>Procesor pomaga Administratorowi w realizacji praw osób, których dane dotyczą, oraz w wypełnianiu obowiązków z art. 32–36 RODO.</li>
      <li>Procesor zgłasza Administratorowi naruszenie ochrony danych bez zbędnej zwłoki, nie później niż w ciągu 48 godzin od jego stwierdzenia.</li>
      <li>Po zakończeniu Usługi Procesor usuwa dane w terminie 30 dni, chyba że przepisy wymagają ich dalszego przechowywania; na prośbę Administratora przed usunięciem umożliwia ich eksport.</li>
      <li>Procesor udostępnia informacje niezbędne do wykazania spełnienia obowiązków i umożliwia audyt, po uprzednim uzgodnieniu terminu.</li>
    </ol>
    <h2>§3. Dalsze powierzenie</h2>
    <p>Administrator wyraża ogólną zgodę na korzystanie przez Procesora z podmiotów przetwarzających: Supabase Inc. (baza danych, serwery w UE — Frankfurt), Cloudflare Inc. (hosting) oraz dostawcy modeli AI: OpenRouter i operatorzy modeli, którzy nie zapisują przekazanej treści i nie uczą na niej modeli, albo dostawca, którego konto lub klucz API podał Administrator (OpenRouter, OpenAI, Google lub Anthropic), na warunkach tego konta. Przed przekazaniem do dostawcy AI dane osobowe są pseudonimizowane. Przekazanie danych poza EOG odbywa się na podstawie standardowych klauzul umownych Komisji Europejskiej. Procesor informuje o zamiarze zmiany podprocesorów z 14-dniowym wyprzedzeniem; Administrator może zgłosić sprzeciw i wypowiedzieć Usługę.</p>
    <h2 id="statystyka">§4. Wspólna statystyka branży (dobrowolna)</h2>
    <ol>
      <li>Administrator może włączyć w ustawieniach kalendarza wspólną statystykę, która sprawdza, czy zaliczka zmniejsza liczbę nieobecności w jego branży. Domyślnie jest wyłączona, a brak zgody nie ogranicza żadnej innej funkcji.</li>
      <li>Włączenie oznacza przyjęcie tego paragrafu i jest udokumentowanym poleceniem dla Procesora, by policzył, ile terminów Administratora z ostatnich 12 miesięcy się odbyło, a na ile nikt nie przyszedł, osobno z zaliczką i bez niej, i połączył te liczby z wynikami innych firm z tej samej branży. Usługa zapisuje datę decyzji i konto, z którego ją podjęto.</li>
      <li>Wynik jest wyłącznie zbiorczy. Powstaje dopiero wtedy, gdy w każdej z porównywanych grup jest co najmniej 5 firm. Nie zawiera nazw firm, liczb pojedynczej firmy ani danych osób. Statystyka nie korzysta z treści wiadomości, notatek ani danych z połączonych kont.</li>
      <li>Wynik widzą firmy z tej branży, które biorą udział, oraz Procesor. Procesor może go publikować, na przykład jako informację o tym, w jakich branżach zaliczka pomaga.</li>
      <li>Administrator może wyłączyć statystykę w każdej chwili. Od tego momentu jego terminy nie są liczone. Procesor nie przechowuje osobnej kopii tych danych.</li>
    </ol>
    <h2>§5. Postanowienia końcowe</h2>
    <p>Odpowiedzialność stron określa Regulamin i przepisy RODO. W sprawach nieuregulowanych stosuje się prawo polskie.</p>
  </LegalPage>;
}
