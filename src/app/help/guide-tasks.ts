/**
 * Przewodnik „Co chcesz zrobić?”. Każde zadanie otwiera właściwy ekran i podświetla to, co trzeba kliknąć.
 * Kroków jest mało, bo osoba prowadzona za rękę ma zrobić jedną rzecz, a nie poznać cały ekran.
 */
export type GuideStep = {
  /** Selektory po kolei od najlepszego: podświetlamy pierwszy, który jest na ekranie. */
  target: string[];
  title: string; text: string;
  /** Co powiedzieć, gdy tego elementu nie ma (np. kalendarz nie jest jeszcze ustawiony). */
  missing?: string;
  /** Gdy to widać, elementu na pewno nie będzie, więc nie czekamy. */
  absent?: string;
  /** Bez elementu krok nie ma sensu, więc go pomijamy. */
  optional?: boolean;
  /** Część ekranu (z adresu po #), którą trzeba otworzyć, żeby element było widać. */
  open?: string;
  /** Kliknięcie w podświetlone miejsce prowadzi dalej albo kończy przewodnik, bo otwiera się formularz. */
  onClick?: "next" | "done";
};
export type GuideTask = { key: string; icon: string; title: string; hint: string; path: string; query?: string;
  /** Zadanie ma sens, gdy plan obejmuje choć jeden z tych ekranów (domyślnie: ekran zadania). */
  needs?: string[];
  steps: GuideStep[] };

/** Kreator kalendarza albo informacja, że nie jest ustawiony. */
const CALENDAR_SETUP = ".cal-setup, .cal-empty";

export const GUIDE_TASKS: GuideTask[] = [
  { key: "poczta", icon: "sms", title: "Połączyć pocztę", hint: "Gmail albo inny e-mail", path: "/integrations", steps: [
    { open: "gmail", target: ["#gmail .int-upgrade", "#gmail .int-flow-step.is-current", "#gmail .int-actions", "#gmail"], title: "Tu łączysz Gmaila", text: "Zrób to, co jest w ramce, i przejdź do następnej. Jeśli widzisz przycisk „Połącz Gmail”, wystarczy go kliknąć. Masz inną pocztę? Kliknij „Dalej”." },
    { open: "inna-poczta", target: ["#inna-poczta .int-pane", "#inna-poczta"], title: "Masz inną pocztę niż Gmail?", text: "Połącz ją tutaj: Onet, WP, Interia, o2, iCloud albo pocztę z własną domeną. Wystarczy jedna skrzynka." },
  ] },
  { key: "facebook", icon: "share", title: "Połączyć Facebooka", hint: "Messenger, Instagram i posty", path: "/integrations", needs: ["/inbox", "/social"], steps: [
    { open: "facebook", target: ["#facebook .int-upgrade", "#facebook .int-flow-step.is-current", "#facebook .int-actions", "#facebook"], title: "Tu łączysz Facebooka", text: "Idź po kolei po ramkach. Między krokiem 2 a 3 dodajemy Cię ręcznie, zwykle tego samego dnia, więc możesz wtedy zamknąć stronę i wrócić później." },
  ] },
  { key: "ai", icon: "flash", title: "Połączyć darmowe AI", hint: "Pisze odpowiedzi i posty", path: "/integrations", needs: ["/inbox", "/social", "/quotes"], steps: [
    { open: "model-ai", target: ["#model-ai .primary-button", "#model-ai"], title: "Tu łączysz AI", text: "Kliknij „Połącz AI”, załóż darmowe konto albo zaloguj się i potwierdź. Resztę ustawimy sami." },
  ] },
  { key: "wizyta", icon: "calendar-add", title: "Zapisać klienta na termin", hint: "Nowa wizyta albo pobyt", path: "/calendar", steps: [
    { target: ['[data-guide="visit-new"]'], absent: CALENDAR_SETUP, onClick: "done", title: "Kliknij ten przycisk", text: "Otworzy się formularz. Wpisz klienta, wybierz usługę i godzinę, a na końcu kliknij „Zapisz”.", missing: "Najpierw ustaw kalendarz: wybierz swoją branżę i idź dalej przyciskami na ekranie. To chwila. Potem dodasz pierwszy termin." },
  ] },
  { key: "uslugi", icon: "receipt-2", title: "Zmienić usługi i ceny", hint: "Czas, cena, zdjęcia i opis", path: "/calendar", query: "zakladka=uslugi", steps: [
    { target: [".cal-offer-main"], absent: CALENDAR_SETUP, onClick: "done", optional: true, title: "Kliknij, żeby zmienić", text: "Tak zmienisz cenę, czas, opis i zdjęcia. Na końcu kliknij „Zapisz”." },
    { target: ['[data-guide="offer-new"]'], absent: CALENDAR_SETUP, onClick: "done", title: "Tu dodasz nową pozycję", text: "Wystarczy nazwa i czas trwania. Cenę i zdjęcia możesz dodać później.", missing: "Najpierw ustaw kalendarz: wybierz swoją branżę i idź dalej przyciskami na ekranie. Usługi podpowiemy." },
  ] },
  { key: "rezerwacje", icon: "link-2", title: "Wysłać link do rezerwacji", hint: "Klienci zapiszą się sami", path: "/calendar", query: "zakladka=rezerwacje", steps: [
    { target: [".cal-online .ui-switch-row"], absent: CALENDAR_SETUP, title: "Rezerwacje online", text: "Ten przełącznik ma być włączony. Wtedy klienci widzą wolne terminy i zapisują się sami.", missing: "Najpierw ustaw kalendarz: wybierz swoją branżę i idź dalej przyciskami na ekranie. Link dostaniesz na końcu." },
    { target: [".cal-online .cal-send"], absent: CALENDAR_SETUP, optional: true, title: "Skopiuj link i wyślij", text: "Kliknij „Kopiuj link” i wklej go w wiadomości do klienta albo w opisie firmy na Facebooku." },
  ] },
  { key: "odpowiedz", icon: "messages-2", title: "Odpisać klientowi", hint: "Asystent przygotuje odpowiedź", path: "/inbox", steps: [
    { target: [".ws-row"], absent: ".inbox-empty-state, .ws-empty", onClick: "next", title: "Kliknij wiadomość", text: "Najnowsze są na górze. Po kliknięciu zobaczysz całą rozmowę.", missing: "Nie ma tu jeszcze wiadomości. Pojawią się same, gdy klient napisze. Jeśli skrzynka nie jest połączona, zacznij od „Połączyć pocztę”." },
    { target: [".ws-dock"], optional: true, title: "Sprawdź i wyślij", text: "Gdy odpowiedź jest gotowa, przeczytaj ją i popraw, co chcesz. Gdy jej nie ma, kliknij „Przygotuj odpowiedź z AI”. Wyjdzie dopiero, gdy klikniesz „Wyślij teraz”." },
  ] },
  { key: "post", icon: "magicpen", title: "Napisać post", hint: "Na Facebooka i Instagrama", path: "/social", query: "tab=generator", steps: [
    { target: [".content-form textarea"], title: "O czym ma być post?", text: "Wpisz temat w kilku słowach, np. „wolne terminy w piątek”." },
    { target: [".content-actions .primary-button"], onClick: "done", title: "Teraz kliknij tutaj", text: "Asystent napisze kilka wersji. Wybierzesz jedną, poprawisz ją i opublikujesz albo zaplanujesz na później." },
  ] },
];

export const guideTask = (key: string | null) => GUIDE_TASKS.find(task => task.key === key) || null;
