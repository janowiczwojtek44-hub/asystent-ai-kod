# Asystent AI

Aplikacja dla małych firm: skrzynka, w której asystent przygotowuje odpowiedzi klientom, kalendarz z rezerwacjami online, oferty z cennika, posty na Facebooka i Instagrama, kartoteka klientów i statystyki.

Next.js, React, TypeScript i Supabase (PostgreSQL, logowanie, pliki).

## Uruchomienie na komputerze

1. `npm install`
2. `npx supabase start` uruchamia lokalną bazę i zakłada w niej tabele z `supabase/migrations/`.
3. Skopiuj `.env.example` do `.env.local` i uzupełnij wartości.
4. `npm run dev`

## Polecenia

- `npm run lint`: ESLint
- `npm test`: testy
- `npm run build`: gotowa wersja aplikacji
