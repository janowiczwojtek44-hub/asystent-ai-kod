# redact-pl

Ukrywa polskie dane osobowe, zanim tekst trafi do AI, i przywraca je w odpowiedzi. Działa u Ciebie, bez modelu, bez sieci i bez zależności.

*Hides Polish personal data before a text goes to an LLM and puts it back in the answer. Runs locally: no model, no network, no dependencies. [English below](#in-english).*

```js
import { redactPersonalData, restoreReply } from "redact-pl";

const { text, map } = redactPersonalData("Dzień dobry, tu Kasia Nowak, PESEL 90010112345. Proszę o telefon: 601-234-567, ul. 3 Maja 12/4. Budżet 80-120 zł.");
// Dzień dobry, tu [OSOBA_1], PESEL [PESEL_1]. Proszę o telefon: [TELEFON_1], [ADRES_1]. Budżet 80-120 zł.

const answer = "Pani [OSOBA_1], oddzwonimy pod numer [TELEFON_1]."; // to napisało AI
restoreReply(answer, map);
// Pani Kasiu, oddzwonimy pod numer 601-234-567.
```

```
npm install redact-pl
```

## Co ukrywa

| Znacznik | Co | Przykłady |
|---|---|---|
| `OSOBA` | imiona i nazwiska, także odmienione, zdrobnione i małą literą | „pana Marka Zielińskiego”, „pozdrawiam ania kowalczyk” |
| `PESEL`, `DOWOD`, `PASZPORT`, `NIP` | dokumenty, z cyframi kontrolnymi tam, gdzie pomagają | „dowód cbx123456”, „seria ABC nr 123456” |
| `KONTO`, `IBAN`, `KARTA` | rachunki i karty, ze spacjami, myślnikami albo ciągiem | „61-1090-1014-…” |
| `TELEFON` | polskie i zagraniczne | „601.234.567”, „(22) 123 45 67”, „48601234567” |
| `EMAIL` | adresy e-mail | „biuro (at) firma.pl” |
| `ADRES`, `KOD` | ulice, wsie bez ulic, kody pocztowe | „ul. 3 Maja 12/4”, „mieszkam w Lubikowie 12” |

Równie ważne jest to, co **zostaje**: „budżet 80-120 zł” to nie kod pocztowy, „blaty 100 200 300 cm” to nie telefon, a „Róże na sobotę” to nie osoba. Inaczej AI odpowiadałoby bez sensu.

## Funkcje

- `redactPersonalData(text, { names, keep })` → `{ text, map }`
- `redactParts([temat, treść, …], opcje)` → `{ parts, map, restore }`: kilka tekstów naraz, ta sama osoba ma w każdym ten sam znacznik.
- `restorePersonalData(text, map)`: przywraca tylko znaczniki, które sama wydała.
- `restoreReply(text, map)`: to samo, ale dla odpowiedzi do tej osoby. Zwrot dostaje samo imię w wołaczu („Hej Anno!”, „Panie Piotrze”), a gdy imienia nie ma w słowniku, zostaje samo powitanie („Hej!”).
- `replaceTokens(text)`: znaczniki zamienione na zwykłe słowa („klient”, „numer telefonu”), gdy tekst ma zostać na dłużej bez danych.

`names`: imiona i nazwiska, które już znasz, np. z nagłówka maila (`senderDisplayName("Anna Nowak <anna@…>")`). Ukryje je także odmienione.
`keep`: teksty, które AI i tak dostaje, np. opis Twojej firmy. Imiona pracowników, telefon i adres firmy zostają wtedy widoczne, więc AI rozumie pytanie „czy Kasia ma wolne?”.

## Czego nie obiecuje

- To reguły i słownik, a nie gwarancja. Rzadkie nazwisko bez imienia i kontekstu albo adres bez „ul.” może przejść. Przed użyciem sprawdź na swoich tekstach.
- To pseudonimizacja, a nie anonimizacja: `map` pozwala odtworzyć dane. Trzymaj go u siebie i nie wysyłaj do AI. W rozumieniu RODO nadal przetwarzasz dane osobowe.

## In English

`redactPersonalData(text)` replaces Polish personal data with tokens such as `[OSOBA_1]` (person), `[TELEFON_1]` (phone), `[ADRES_1]` (address), `[PESEL_1]`, `[DOWOD_1]` (ID card), `[PASZPORT_1]` (passport), `[NIP_1]` (tax number), `[KONTO_1]` / `[IBAN_1]` (bank account), `[KARTA_1]` (payment card), `[EMAIL_1]` and `[KOD_1]` (postcode). Send the text to any model, then call `restorePersonalData(answer, map)`. For a Polish reply to that person use `restoreReply(answer, map)`: it greets by first name in the vocative (`Hej Anno!`), or without a name when it is not in the dictionary.

It knows Polish inflection (`Marek` → `Marka`, `Markowi`), diminutives and lower-case signatures, and it leaves prices, sizes and dates alone. It is rule-based, so test it on your own data; keep `map` on your side, because this is pseudonymisation, not anonymisation.

## Licencja

MIT
