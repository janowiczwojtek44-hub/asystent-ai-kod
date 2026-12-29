# OgarniAI – Asystent AI dla firm

**Od „hej, ile kosztuje?” na Instagramie do pieniędzy w kasie, w jednej aplikacji.**

Asystent odpisuje klientom, liczy ofertę z cennika i umawia termin. Na koniec właściciel widzi, który kanał naprawdę zarabia. Dla małych firm w Polsce: salonów, warsztatów, ekip remontowych, gabinetów i noclegów.

![Kafelek ze Statystyk: Instagram przyniósł Ci 2340 zł z 14 wizyt, a obok przychód z każdego kanału](.github/readme/statystyki.png)

## Co jest pod spodem

### „6 osób dalej czeka na odpowiedź”

„Oszczędza czas” mówi każda aplikacja. Tu właściciel łączy skrzynkę i po paru minutach widzi, ilu klientów z ostatnich 30 dni nie dostało odpowiedzi, z imienia i z gotowym szkicem. Aplikacja zagląda też do folderu Wysłane, więc nie liczy osób, którym ktoś odpisał z telefonu. Najpierw czyta same nagłówki, a AI dopiero to, o co poprosi właściciel.

Kod: [kto czeka](src/lib/inbox/waiting.mjs), [przegląd skrzynki krok po kroku](src/lib/inbox/review-server.ts), [zasady przeglądu](src/lib/inbox/mail-review.mjs)

### Dziura w kalendarzu łata się sama

Ktoś odwołuje wizytę, a osoby, które chciały przyjść wcześniej, dostają e-mail: „zwolniło się jutro o 14:00, bierzesz?”. Kto pierwszy kliknie, ten ma, bo o wyścigu dwóch osób rozstrzyga blokada w bazie. Wieczorem właściciel widzi „odzyskane 180 zł”.

Kod: [kolejka w bazie](supabase/migrations/0109_fill_freed_slots.sql), [komu zaproponować](src/lib/booking/openings.mjs)

### Skąd przyszły pieniądze

Firmy płacą za Instagram i nie wiedzą, czy coś daje. Tutaj wizyta pamięta rozmowę, ofertę i link, od których się zaczęła, więc statystyki mówią wprost: „Instagram przyniósł Ci 2340 zł”. Wystarcza znak w linku (`?z=instagram`), bez ciasteczek i śledzenia osób. W poniedziałek rano te liczby przychodzą jednym mailem, razem z wizytami umówionymi po godzinach.

Kod: [zapytanie w bazie](supabase/migrations/0105_money_by_channel.sql), [skąd przyszedł klient](src/lib/booking/origin.mjs), [podsumowanie](src/lib/stats/channels.mjs), [poniedziałkowy raport](src/lib/stats/weekly.mjs)

### Dane osobowe znikają, zanim zobaczy je AI

[`redact-pl`](packages/redact-pl/README.md) to osobna paczka bez zależności. Rozpoznaje PESEL, dowód, paszport, NIP, konto, kartę, telefon, adres i nazwiska w polskiej odmianie, a po odpowiedzi AI wstawia je z powrotem.

```js
redactPersonalData("Tu Kasia Nowak, PESEL 90010112345. Proszę o telefon: 601-234-567, ul. 3 Maja 12/4.").text;
// Tu [OSOBA_1], PESEL [PESEL_1]. Proszę o telefon: [TELEFON_1], [ADRES_1].
```

### „Umów mnie na czwartek”

Silnik terminów zna przerwy między wizytami, ekipy, pokoje, grupy i zaliczki. Baza zakłada blokadę i przy zapisie sprawdza wszystko jeszcze raz, więc gdy trzy osoby w tej samej chwili biorą dwa ostatnie miejsca, zapisują się dwie.

Na tym samym kodzie stoją strona rezerwacji i serwer MCP (`/api/mcp`) z dwoma narzędziami: `wolne_terminy` i `umow_termin`. Klient mówi swojemu asystentowi AI „umów mnie na czwartek”, a termin wpada do kalendarza fryzjera. Każda firma włącza to u siebie, a zgodę drugi raz sprawdza baza.

Kod: [rezerwacja od początku do końca](src/lib/booking/book-online.ts), [blokada i zapis](supabase/migrations/0106_assistant_booking.sql), [narzędzia MCP](src/lib/mcp/booking-tools.ts)

### Skąd asystent to wie

Fakty o firmie dostają numery, a model musi podać, z których skorzystał. Kod sprawdza, czy te numery istnieją i czy fakt naprawdę pasuje do odpowiedzi, bo model potrafi je zmyślić. Pod szkicem właściciel czyta „ceny z profilu firmy, wolne terminy z kalendarza”. Kwota, której nie ma w danych firmy, blokuje automatyczną wysyłkę.

Kod: [numerowanie i sprawdzanie faktów](src/lib/inbox/sources.mjs)

### Przy jakiej cenie klienci przestają się zgadzać

Po 30 ofertach ze znanym wynikiem aplikacja pokazuje, od jakiej kwoty klienci danej usługi wyraźnie częściej rezygnują. Jeśli różnica może być przypadkiem, nie ogłasza żadnej kwoty.

Kod: [obliczenia](src/lib/quotes/acceptance.mjs)

### Asystent pisze jak ta jedna firma

Szkic AI zostaje obok wersji, którą właściciel naprawdę wysłał. Kilka takich par trafia do polecenia, z ukrytymi danymi klientów, i kolejne odpowiedzi brzmią coraz bardziej jak ta firma. Kod może napisać każdy, tych par nie ma nikt inny.

Kod: [wybór przykładów](src/lib/inbox/style-examples.mjs), [zapis szkicu](supabase/migrations/0103_ai_draft.sql)

### Pytania, na które AI nie znało odpowiedzi

Zamiast zgadywać, asystent zapisuje pytanie i czeka na człowieka. Raz dziennie pokazuje jedno: „3 osoby pytały o to samo, co im odpisać?”. Właściciel odpowiada raz, a szkice do wszystkich, którzy pytali, piszą się same. Te same pytania podpowiadają tematy postów.

Kod: [tabela pytań](supabase/migrations/0104_knowledge_gaps.sql), [grupowanie](src/lib/knowledge/gaps.mjs), [pytanie dnia](src/lib/knowledge/daily.mjs)

### Czy zaliczka zmniejsza liczbę nieobecności

Odpowiedź z danych firm z jednej branży: za ich zgodą, zbiorczo i dopiero od 5 firm w każdej z dwóch porównywanych grup. Pilnuje tego baza, więc liczb jednej firmy nie widać nawet w panelu administratora.

Kod: [zasady w bazie](supabase/migrations/0107_deposit_effect.sql)

## Na czym można polegać

- **Jedna odpowiedź, nie dwie.** Automat, ręczna odpowiedź i podwójne kliknięcie idą przez [jedną funkcję wysyłki](src/lib/inbox/send.ts) z [blokadą w bazie](supabase/migrations/0102_reply_lock.sql).
- **Wiadomości nie giną.** Gdy baza nie odpowiada, [webhook Meta](src/app/api/webhooks/meta/route.ts) zwraca 503, a Meta ponawia później.
- **Kwoty liczy cennik, nie AI.** Reklamacje, zaliczki i pytania bez pewnej odpowiedzi zawsze czekają na człowieka.
- **Firmy oddziela baza, a nie sama aplikacja.** Każda tabela ma Row Level Security. [Test](supabase/tests/0000_every_table_is_closed.sql) nie przepuści nowej tabeli bez niego.
- **Tokeny i klucze API leżą w bazie zaszyfrowane** (AES-256-GCM).
- **Ponad 850 testów aplikacji i ponad 1100 sprawdzeń bazy**, w tym próby zajrzenia do danych cudzej firmy.

Next.js 15, React 19, TypeScript i Supabase (PostgreSQL, logowanie, pliki).

## Uruchomienie

Potrzebne są Node.js 24 i Docker.

1. `npm install`
2. `npx supabase start` uruchamia lokalną bazę, zakłada w niej wszystkie tabele i włącza wszystkie moduły.
3. Skopiuj `.env.example` do `.env.local`. Adres i klucze lokalnej bazy wypisze `npx supabase status`.
4. `npm run dev` i otwórz http://localhost:3000.
5. Załóż konto i włącz okres próbny. Przez 14 dni masz wszystkie moduły.

Na dłużej: dopisz swoje konto do tabeli `public.system_admins`, a w panelu `/admin` utwórz pakiet i przyznaj go sobie.

Kolejne pola w `.env.local` włączają następne części: AI, pocztę, Kalendarz Google, Facebooka i Instagram.

| Polecenie | Co robi |
|---|---|
| `npm test` | testy aplikacji i paczki `redact-pl` |
| `npx supabase test db` | testy uprawnień i reguł w bazie |
| `npm run lint` | ESLint |
| `npm run build` | wersja produkcyjna |

Te same cztery sprawdzenia GitHub uruchamia sam przy każdej zmianie: [testy.yml](.github/workflows/testy.yml).

## Gdzie co jest

| Folder | Zawartość |
|---|---|
| `src/app` | ekrany i API |
| `src/lib/inbox` | skrzynka: szkice, styl, wysyłka |
| `src/lib/booking` | terminy, pobyty, zaliczki, rezerwacja online |
| `src/lib/mcp` | serwer MCP dla asystentów AI klientów |
| `src/lib/quotes` | cennik, oferty i odpowiedzi klientów na ceny |
| `src/lib/knowledge` | pytania, na które AI nie znało odpowiedzi |
| `src/lib/stats` | statystyki |
| `packages/redact-pl` | maskowanie polskich danych osobowych |
| `supabase/migrations` | baza: tabele, uprawnienia i funkcje |
| `supabase/tests` | testy bazy |
