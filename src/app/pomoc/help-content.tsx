import { Children, isValidElement, type ReactNode } from "react";
import Link from "next/link";
import { StartTourButton } from "@/app/help/guide-tour";
import SetupHelp from "@/app/help/setup-help";
import TaskList from "@/app/help/task-list";
import Faq, { type Answer } from "@/app/pomoc/faq";
import { RowIcon } from "@/app/ui/workspace";

const TABS: { href: string; icon: string; name: string; text: string }[] = [
  { href: "/", icon: "home-2", name: "Start", text: "Twój dzień na jednym ekranie: najbliższe wizyty, sprawy do załatwienia i praca asystenta." },
  { href: "/inbox", icon: "messages-2", name: "Skrzynka odbiorcza", text: "Wszystkie wiadomości od klientów w jednym miejscu, z gotowymi odpowiedziami do wysłania lub zaplanowania." },
  { href: "/calendar", icon: "calendar-1", name: "Kalendarz", text: "Wizyty, usługi, rezerwacje online i przypomnienia dla klientów, także z Twoim Kalendarzem Google." },
  { href: "/clients", icon: "people", name: "Klienci", text: "Lista klientów z historią wizyt, notatkami i jednym przyciskiem do telefonu albo SMS-a." },
  { href: "/quotes", icon: "receipt-2", name: "Cennik", text: "Twoje usługi i ceny, z których asystent liczy kwoty w odpowiedziach i ofertach PDF." },
  { href: "/social", icon: "share", name: "Social media", text: "Posty na Facebooka i Instagrama napisane przez asystenta, do publikacji od razu albo później." },
  { href: "/style", icon: "magicpen", name: "Styl i wiedza AI", text: "Jak asystent ma pisać, co wie o Twojej firmie i o co klienci pytali, a on nie znał odpowiedzi." },
  { href: "/statistics", icon: "chart-2", name: "Statystyki", text: "Ile czasu oszczędził Ci asystent, ile zarabiasz na wizytach i który kanał przynosi Ci pieniądze." },
  { href: "/integrations", icon: "link-2", name: "Integracje", text: "Połączenie poczty, Facebooka, Instagrama, WhatsAppa i kalendarza z asystentem." },
  { href: "/company", icon: "building", name: "Profil firmy", text: "Nazwa, adres, godziny otwarcia i opis firmy, z których korzysta asystent." },
  { href: "/settings", icon: "setting-2", name: "Konto", text: "Twoje dane logowania, hasło i ustawienia prywatności." },
  { href: "/plans", icon: "crown-1", name: "Plany i cennik", text: "Twój pakiet, okres próbny i co zawierają wyższe plany." },
];

type Question = { q: string; a: ReactNode; weeklyOnly?: boolean };
const VISITS: Question[] = [
  { q: "Jak uruchomić rezerwacje online?", a: <>Wejdź w <Link href="/calendar">Kalendarz</Link> i wybierz swoją branżę. Usługi, godziny i zasady ustawimy od razu, a Ty tylko je poprawisz. Potem w zakładce „Rezerwacje online” włącz stronę i skopiuj link.</> },
  { q: "Jak dodać zdjęcia, opis i cenę usługi albo pokoju?", a: <>W <Link href="/calendar?zakladka=uslugi">Kalendarzu</Link> kliknij usługę, pokój albo domek. Dodasz do 12 zdjęć, opis, udogodnienia i cenę, a klient zobaczy je, zanim wybierze termin. Zdjęcia zmniejszymy sami i usuniemy z nich zapisaną lokalizację.</> },
  { q: "Mam kilka takich samych pokoi. Jak je dodać?", a: <>W <Link href="/calendar?zakladka=uslugi">Kalendarzu</Link> otwórz pokój, włącz „Mam kilka takich samych pokoi” i wpisz ich numery. Gość zobaczy na stronie jeden pokój, a my przydzielimy mu wolny. Numer widzisz tylko Ty: w kalendarzu i w powiadomieniach.</> },
  { q: "Pokoje są takie same, ale mają inny widok. Jak to pokazać?", a: <>W <Link href="/calendar?zakladka=uslugi">Kalendarzu</Link> otwórz pokój i obok każdego numeru wpisz, czym się różni, np. „widok na staw”. Pod zdjęciem wybierz, który pokój na nim jest. Goście zobaczą numery z opisami i będą mogli wybrać konkretny pokój. Wybór możesz wyłączyć.</> },
  { q: "Jak samemu wpisać pobyt gościa, który zadzwonił?", a: <>W <Link href="/calendar">Kalendarzu</Link> kliknij „Nowy pobyt” albo wolne pole przy pokoju. Możesz też wpisać jednym zdaniem w pasku u góry, np. „Kowalscy 5-8.07 nr 4”. Te noce od razu znikną ze strony rezerwacji.</> },
  { q: "Skąd mam wiedzieć, o której przyjadą goście?", a: <>W <Link href="/calendar?zakladka=rezerwacje">Kalendarzu, w zakładce „Rezerwacje online”</Link>, włącz pytanie o godzinę przyjazdu. Bez niej gość nie zarezerwuje pobytu. Dostanie potwierdzenie z godziną i Twoim numerem na wypadek zmiany, a Ty zobaczysz w kalendarzu, kto i o której przyjedzie.</> },
  { q: "Jak przyjmować rezerwacje z zaliczką?", a: <>W <Link href="/calendar?zakladka=rezerwacje">Kalendarzu, w zakładce „Rezerwacje online”</Link>, włącz zaliczki i wpisz numer konta. Klient dostanie kwotę, tytuł przelewu i kod QR, a termin będzie na niego czekał. Gdy pieniądze dotrą na Twoje konto, kliknij „Wpłynęła”, a potwierdzenie wyjdzie samo. Nie pośredniczymy w płatnościach i nie bierzemy prowizji.</> },
  { q: "Czy przy zadatku muszę oddać podwójną kwotę, gdy to ja odwołam?", a: <>Nie, jeśli umówisz się z klientem inaczej. W <Link href="/calendar?zakladka=rezerwacje">Kalendarzu, w zakładce „Rezerwacje online”</Link>, wybierz „Zadatek”, a pod nim „Oddajesz tę samą kwotę”. Klient przeczyta tę zasadę przed wpłatą. Zmiana dotyczy nowych rezerwacji.</> },
  { q: "Jak wpisać śniadanie w innej cenie dla dorosłych i dla dzieci?", a: <>W <Link href="/quotes/pricing">Cenniku</Link> dodaj usługę i jako jednostkę wybierz „osoba za dobę”. Pojawią się dwie ceny: dla dorosłych i dla dzieci. Możesz zmienić ich nazwy i dodać kolejne grupy. Asystent zapyta gościa o liczbę osób i dób, a kwotę policzymy sami, np. 70 zł × 2 osoby × 4 doby.</> },
  { q: "Czy muszę opisywać każde zdjęcie w galerii?", a: <>Nie. Po dodaniu zdjęć w <Link href="/social">Social media</Link> AI samo ogląda je i wpisuje krótki opis. Zdjęciom, które już tam są, dodasz opisy przyciskiem „Opisz przez AI”. Każdy opis możesz poprawić, a filmy opisz ręcznie. Oglądanie zdjęć zużywa trochę limitu AI z Twojego planu.</> },
  { q: "Jak dodać logo na stronę rezerwacji i ofertę?", a: <>W <Link href="/company">Profilu firmy</Link> kliknij „Dodaj logo” i wybierz obrazek z telefonu albo komputera. Rozmiar i tło dopasujemy sami.</> },
  { q: "Czy przypomnienia kosztują?", a: "Nie. E-maile o wizytach wychodzą z Twojej własnej skrzynki, a SMS wysyłasz ze swojego telefonu: treść jest już wpisana, klikasz „Wyślij”. Płatnych bramek SMS nie używamy." },
  { q: "Dlaczego klient nie dostał przypomnienia?", a: <>Najczęściej w wizycie brakuje adresu e-mail albo w <Link href="/integrations">Integracjach</Link> nie ma połączonej skrzynki. Sprawdź też kartę klienta: może mieć wyłączone wiadomości o wizytach.</> },
  { q: "Jak przenieść klientów z Excela, zeszytu albo telefonu?", a: <>W <Link href="/clients">Klientach</Link> kliknij „Wczytaj listę” i wklej ją, wybierz plik albo kontakty z telefonu. Rozpoznamy imię, numer i e-mail, pokażemy podgląd i pominiemy powtórki.</> },
  { q: "Klient chce odwołać wizytę. Musi dzwonić?", a: "Nie. W każdej wiadomości ma link do swojej wizyty, gdzie ją potwierdzi, przełoży albo odwoła. O każdej zmianie dowiesz się e-mailem i na ekranie Start, a zwolniony termin od razu wraca do rezerwacji." },
  { q: "Ktoś odwołał wizytę. Jak zapełnić ten termin?", a: <>Włącz to raz w <Link href="/calendar?zakladka=przypomnienia">Kalendarzu, w zakładce „Przypomnienia”</Link>. Osoby, które zaznaczyły, że chcą przyjść wcześniej, dostaną e-mail z wolną godziną. Kto pierwszy kliknie, ten ją ma, a jego poprzedni termin wraca do rezerwacji. Na ekranie Start zobaczysz, ile udało się odzyskać.</> },
  { q: "Skąd wiem, czy Instagram się opłaca?", a: <>W <Link href="/statistics">Statystykach</Link> zobaczysz, ile pieniędzy przyniósł każdy kanał. Umawiaj klientów przyciskiem w rozmowie albo z oferty, a na profilu wstaw link do rezerwacji. Resztę rozpoznamy sami.</> },
  { q: "Czy klient może umówić się przez swojego asystenta AI?", a: <>Tak, gdy włączysz to w <Link href="/calendar?zakladka=rezerwacje">Kalendarzu, w zakładce „Rezerwacje online”</Link>. Asystent widzi te same wolne godziny co klient na Twojej stronie, a przed zapisem musi zapytać go o zgodę, także na zaliczkę.</> },
  { q: "Czy mogę widzieć wizyty w kalendarzu w telefonie?", a: <>Tak. W <Link href="/calendar?zakladka=telefon">Kalendarzu, w zakładce „Telefon i Google”</Link>, jest link do kalendarza Apple, Google albo Outlook.</> },
];
const FAQ: Question[] = [
  { q: "Rozłączyłem Facebooka albo Gmaila. Czy muszę przechodzić wszystkie kroki od nowa?", a: <>Nie. W <Link href="/integrations">Integracjach</Link> kliknij „Połącz Facebook” albo „Połącz Gmail” i zaloguj się tym samym kontem co wcześniej. Wyjątek to Gmail połączony hasłem aplikacji: przy rozłączeniu usuwamy to hasło, więc trzeba je wkleić albo utworzyć nowe.</> },
  { q: "Od czego zacząć?", a: <>Wejdź w <Link href="/integrations">Integracje</Link> i połącz jedną skrzynkę (Gmail albo inną pocztę). Potem uzupełnij <Link href="/company">Profil firmy</Link>, żeby asystent wiedział, jak odpowiadać.</> },
  { q: "Jak sprawdzić, komu nie odpisałem?", a: <>W Skrzynce kliknij <Link href="/inbox/waiting">„Kto czeka”</Link>. Przejrzymy e-maile z ostatnich 30 dni razem z folderem Wysłane i pokażemy osoby, które dalej czekają. Najpierw czytamy same nagłówki, a AI pisze odpowiedzi dopiero, gdy o to poprosisz. Niczego nie wyślemy bez Twojego kliknięcia.</> },
  { q: "Skąd wiem, że asystent nie zmyśla?", a: "Pod szkicem jest napisane, skąd asystent to wie, na przykład „ceny z profilu firmy”. Jeśli w odpowiedzi pojawi się kwota, której nie ma w Twoich danych, zobaczysz ostrzeżenie, a taka odpowiedź nigdy nie wyjdzie automatycznie." },
  { q: "Czy asystent sam wysyła wiadomości?", a: "Odpowiedzi czekają na Twoje „Wyślij”, chyba że włączysz automatyczne wysyłanie w Skrzynce. Same wychodzą tylko potwierdzenia i przypomnienia o wizytach, które włączasz w Kalendarzu." },
  { q: "Jak asystent uczy się mojego stylu?", a: <>Poprawiaj szkice po swojemu i wysyłaj. Zapamiętujemy, jak napisał asystent, a jak Ty, i pokazujemy mu kilka takich par przy następnych odpowiedziach. Dane klientów są w nich ukryte. Szczegóły znajdziesz w <Link href="/style">Stylu i wiedzy AI</Link>.</> },
  { q: "Asystent nie znał odpowiedzi na pytanie klienta. Co zrobić?", a: <>W <Link href="/style">Stylu i wiedzy AI</Link> jest lista takich pytań. Raz dziennie jedno z nich pokażemy też na ekranie Start. Odpowiadasz raz, a asystent pisze szkice do wszystkich, którzy o to pytali, i zna odpowiedź na przyszłość. Te same pytania podpowiadamy jako tematy postów.</> },
  { q: "Czy muszę mieć Kalendarz Google, WhatsApp albo Facebooka?", a: "Nie. Do odpowiadania klientom wystarczy jedna skrzynka: e-mail albo Messenger. Kalendarz wizyt i rezerwacje online działają bez żadnych dodatkowych kont." },
  { q: "Jak połączyć Gmaila, żeby się nie rozłączał?", a: <>Hasłem aplikacji. To 16 liter, które Google tworzy dla jednej aplikacji. W <Link href="/integrations#gmail">Integracjach</Link> przejdź przy Gmailu trzy kroki: włącz weryfikację dwuetapową, utwórz hasło i wklej je. Działa od razu i nie wygasa. Jeśli Google pisze, że ustawienie nie jest dostępne na Twoim koncie, weryfikacja jest jeszcze wyłączona albo wybrane jest inne konto. Hasło usuniesz w każdej chwili, także na stronie Google.</> },
  { q: "Dlaczego przy logowaniu przez Google trzeba poczekać do 24 godzin?", a: "Google sprawdza każdą nową aplikację z dostępem do poczty. Do tego czasu wpuszcza tylko konta, które sami dopiszemy do listy. Wyślij nam swój adres w Integracjach, zwykle dodajemy go tego samego dnia. Połączenie hasłem aplikacji tego nie wymaga." },
  { q: "Dlaczego co 7 dni muszę ponownie łączyć Gmail?", a: <>Google tak wymaga, dopóki nie zakończy sprawdzania naszej aplikacji. Wejdź w <Link href="/integrations#gmail">Integracje</Link> i kliknij „Połącz na stałe”, a problem zniknie. Możesz też kliknąć „Połącz ponownie” i wybrać to samo konto. Wiadomości i ustawienia zostaną.</>, weeklyOnly: true },
  { q: "Jak zaplanować wiadomość na później?", a: "W Skrzynce otwórz rozmowę, napisz odpowiedź i kliknij „Zaplanuj”. Godzinę wpisujesz zawsze w czasie polskim. Zaplanowane wiadomości znajdziesz w zakładce „Zaplanowane”." },
  { q: "Zaplanowana wiadomość się nie wysłała. Co zrobić?", a: "W Skrzynce, w zakładce „Zaplanowane”, zobaczysz powód. Jeśli połączenie z kontem wygasło, kliknij „Połącz ponownie”, a potem „Spróbuj ponownie”. Chwilowe problemy asystent ponawia sam (do 3 razy)." },
  { q: "Ile kosztuje AI?", a: <>Nic ponad cenę planu. Nie zakładasz żadnych kont i nie wklejasz kluczy. Każdy plan z asystentem ma miesięczny limit odpowiedzi, wspólny dla wiadomości, komentarzy, ofert i postów. Ile zostało, zobaczysz w <Link href="/integrations#model-ai">Integracjach</Link>. Limit odnawia się pierwszego dnia miesiąca.</> },
  { q: "Co się stanie, gdy skończy się limit odpowiedzi AI?", a: "Wiadomości dalej przychodzą i możesz na nie odpisywać, tylko asystent przestaje pisać. Weź wyższy plan albo poczekaj do pierwszego. Gdy limit jest prawie wykorzystany, wstrzymujemy automatyczne pomysły na posty, żeby reszta została dla klientów." },
  { q: "Czy moje dane są bezpieczne?", a: "Tak. Logujesz się na oficjalnych stronach Google i Facebooka. Zwykłego hasła do tych kont nigdy nam nie podajesz, a hasło aplikacji do poczty trzymamy zaszyfrowane. Dostęp do kont też jest zaszyfrowany, a dane klientów przed wysłaniem do AI są anonimizowane." },
  { q: "Jak mieć asystenta na ekranie telefonu?", a: "Otwórz tę stronę w telefonie. Android (Chrome): menu z trzema kropkami i „Dodaj do ekranu głównego”. iPhone (Safari): „Udostępnij” i „Do ekranu początkowego”. Asystent otworzy się wtedy jak zwykła aplikacja, bez paska przeglądarki." },
  { q: "Jak odłączyć konto?", a: <>W <Link href="/integrations">Integracjach</Link> przy danym koncie kliknij „Rozłącz”. Usuwamy wtedy dostęp z naszego serwera.</> },
];

/** Sam tekst odpowiedzi, także z linków w środku, żeby dało się w nim szukać. */
const plain = (node: ReactNode): string => Children.toArray(node).map(item => isValidElement<{ children?: ReactNode }>(item) ? plain(item.props.children) : String(item)).join("");
const answers = (list: Question[]): Answer[] => list.map(({ q, a }) => ({ q, a, text: `${q} ${plain(a)}`.toLocaleLowerCase("pl") }));

/** Treść strony Pomoc na jednym ekranie: „Co chcesz zrobić?”, częste pytania z szukaniem, kontakt i opis zakładek. */
export default function HelpContent({ weeklyGoogle = false }: { weeklyGoogle?: boolean }) {
  return <div className="content module-page"><h1 className="sr-only">Pomoc</h1><div className="ws help-page">
    <section className="ws-card" id="zadania"><div className="ws-part">
      <header className="ws-part-head"><h2>Co chcesz zrobić?</h2><StartTourButton className="text-button">Pokaż krótki spacer po aplikacji</StartTourButton><p>Otworzymy właściwe miejsce i pokażemy, gdzie kliknąć.</p></header>
      <TaskList />
    </div></section>
    <Faq groups={[{ id: "wizyty", title: "Wizyty i klienci", list: answers(VISITS) }, { id: "skrzynka", title: "Skrzynka, AI i konto", list: answers(FAQ.filter(item => !item.weeklyOnly || weeklyGoogle)) }]} />
    <div id="kontakt"><SetupHelp /></div>
    <section className="ws-card" id="zakladki"><div className="ws-part">
      <header className="ws-part-head"><h2>Co jest w każdej zakładce</h2></header>
      <ul className="help-tabs">{TABS.map(tab => <li key={tab.href}><Link href={tab.href}><RowIcon icon={tab.icon} /><span><strong>{tab.name}</strong><small>{tab.text}</small></span></Link></li>)}</ul>
    </div></section>
  </div></div>;
}
