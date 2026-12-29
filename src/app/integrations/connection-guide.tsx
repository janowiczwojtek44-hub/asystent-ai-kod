import { Flow, Steps } from "@/app/integrations/integration-card";
import { supportMailto } from "@/lib/support-contact";
import { BRAND } from "@/lib/brand.mjs";

const whatsappMail = supportMailto(`${BRAND}: pomoc z WhatsAppem`, "Dzień dobry,\nproszę o pomoc w połączeniu WhatsApp Business.\n\nNazwa firmy: \nNumer WhatsApp: \n");

/** Instagram musi być kontem firmowym połączonym ze stroną — podpowiedź przy połączonym Facebooku. */
export function InstagramBusinessHowTo() {
  return <Steps items={[
    "W aplikacji Instagram: Ustawienia → Typ konta i narzędzia → Przełącz na konto profesjonalne (Firma).",
    "Na Facebooku otwórz swoją stronę → Ustawienia → Połączone konta → Instagram → Połącz konto.",
    "Wróć tutaj i kliknij „Połącz ponownie”, zaznaczając stronę i konto Instagram.",
  ]} />;
}

/** WhatsApp Business: instrukcja dla osób, które chcą go założyć. */
export function WhatsAppHowTo() {
  return <>
    <p className="int-required"><strong>Potrzebujesz:</strong> numeru telefonu, który nie jest używany w zwykłej aplikacji WhatsApp, i konta Meta Business (darmowe).</p>
    <Flow label="Połącz WhatsApp w 5 krokach" steps={[
      { title: "Załóż konto firmy w Meta", text: "Wejdź na business.facebook.com i załóż konto firmy (albo wybierz istniejące)." },
      { title: "Dodaj numer WhatsApp", text: "Ustawienia → Konta → Konta WhatsApp → „Dodaj”. Potwierdź numer kodem SMS." },
      { title: "Wygeneruj klucz dostępu", text: "Ustawienia → Użytkownicy systemowi: dodaj użytkownika (Administrator) i kliknij „Wygeneruj klucz dostępu”. Zaznacz uprawnienia WhatsApp i ważność „Nigdy”." },
      { title: "Skopiuj dwa identyfikatory", text: "W WhatsApp Manager → Telefony: identyfikator numeru telefonu i identyfikator konta WhatsApp Business." },
      { title: "Połącz tutaj", text: "Kliknij „Połącz WhatsApp”, wklej oba identyfikatory i klucz, a potem „Połącz WhatsApp”." },
    ]} />
    <p className="int-muted">Pierwsze 1000 rozmów z klientami w miesiącu jest darmowe. Powyżej opłaty nalicza Meta na Twoim koncie, nie {BRAND}.</p>
    <p className="int-muted">Utknąłeś? <a href={whatsappMail}>Napisz do nas</a> — przeprowadzimy Cię przez to.</p>
  </>;
}
