import type { Metadata } from "next";
import LegalPage from "@/app/legal-page";
import { LEGAL } from "@/lib/legal";

export const metadata: Metadata = { title: "Regulamin" };

export default function TermsPage() {
  return <LegalPage title="Regulamin świadczenia usługi">
    <h2>§1. Postanowienia ogólne</h2>
    <ol>
      <li>Regulamin określa zasady korzystania z usługi {LEGAL.serviceName} dostępnej pod adresem {LEGAL.serviceUrl} (dalej: „Usługa”).</li>
      <li>Usługodawcą jest {LEGAL.companyName}, {LEGAL.address}{LEGAL.nip ? `, NIP ${LEGAL.nip}` : `, ${LEGAL.legalForm}`} (dalej: „Usługodawca”). Kontakt: {LEGAL.email}, tel. {LEGAL.phone}.</li>
      <li>Usługa jest przeznaczona dla przedsiębiorców i osób prowadzących działalność (dalej: „Klient”). Do umów z Klientem nie stosuje się przepisów o prawach konsumenta, z zastrzeżeniem przepisów chroniących przedsiębiorców na prawach konsumenta (art. 385⁵ Kodeksu cywilnego).</li>
    </ol>
    <h2>§2. Zakres usługi</h2>
    <ol>
      <li>Usługa to aplikacja internetowa wspierająca obsługę klientów i marketing firmy: skrzynka odbiorcza z segregowaniem wiadomości, przygotowywanie i — na życzenie Klienta — automatyczne wysyłanie odpowiedzi, generowanie treści, planowanie publikacji, baza wiedzy oraz statystyki.</li>
      <li>Zakres dostępnych funkcji zależy od wykupionego planu opisanego na stronie „Plany i cennik”.</li>
      <li>Usługa korzysta z modeli sztucznej inteligencji dostarczanych przez dostawcę wybranego przez Klienta, na koncie Klienta. Klient ponosi ewentualne koszty u tego dostawcy; Usługa domyślnie używa modeli oznaczonych przez dostawcę jako bezpłatne i nie użyje modelu płatnego bez wyraźnej zgody Klienta.</li>
      <li>Integracje z usługami zewnętrznymi (np. Google, Meta, Microsoft, skrzynki IMAP) działają na podstawie zgód udzielonych przez Klienta i w zakresie, na jaki pozwalają te usługi. Usługodawca nie odpowiada za zmiany, przerwy ani ograniczenia wprowadzone przez dostawców zewnętrznych.</li>
    </ol>
    <h2>§3. Konto i dostęp</h2>
    <ol>
      <li>Korzystanie z Usługi wymaga utworzenia konta. Klient odpowiada za poufność danych logowania i działania wykonane z jego konta.</li>
      <li>Dostęp do funkcji płatnych jest aktywowany przez Usługodawcę po zaksięgowaniu płatności za wybrany plan. Płatność odbywa się poza Usługą, na podstawie rachunku lub danych do przelewu przekazanych przez Usługodawcę.</li>
      <li>Plan obowiązuje przez okres wskazany w ofercie lub rachunku. Brak opłacenia kolejnego okresu skutkuje zablokowaniem funkcji płatnych; dane Klienta pozostają zachowane przez 30 dni, po czym mogą zostać usunięte.</li>
    </ol>
    <h2>§4. Obowiązki Klienta i odpowiedzialność za treści</h2>
    <ol>
      <li>Klient zobowiązuje się korzystać z Usługi zgodnie z prawem, regulaminami usług zewnętrznych (w tym Google, Meta) oraz niniejszym Regulaminem, w szczególności nie wysyłać spamu ani treści bezprawnych.</li>
      <li>Treści przygotowane przez AI są propozycjami. Klient odpowiada za treści publikowane i wysyłane w jego imieniu, w tym za odpowiedzi wysyłane w trybie automatycznym, który włącza samodzielnie. Klient powinien uzupełniać bazę wiedzy wyłącznie prawdziwymi informacjami.</li>
      <li>Klient jest administratorem danych osobowych swoich klientów przetwarzanych w Usłudze. Zasady powierzenia przetwarzania określa <a href="/umowa-powierzenia">Umowa powierzenia przetwarzania danych</a>, stanowiąca część Regulaminu.</li>
    </ol>
    <h2>§5. Dostępność i odpowiedzialność Usługodawcy</h2>
    <ol>
      <li>Usługodawca dokłada starań, aby Usługa działała nieprzerwanie, z zastrzeżeniem przerw technicznych, o których w miarę możliwości uprzedza.</li>
      <li>Odpowiedzialność Usługodawcy wobec Klienta, z jakiegokolwiek tytułu, jest ograniczona do szkody rzeczywistej i do wysokości opłat zapłaconych przez Klienta za ostatnie 3 miesiące korzystania z Usługi. Usługodawca nie odpowiada za utracone korzyści.</li>
    </ol>
    <h2>§6. Reklamacje</h2>
    <ol>
      <li>Reklamacje można składać na adres {LEGAL.email}. Usługodawca odpowiada w ciągu 14 dni.</li>
    </ol>
    <h2>§7. Rozwiązanie umowy</h2>
    <ol>
      <li>Klient może w każdej chwili zrezygnować z Usługi, informując Usługodawcę e-mailem. Opłaty za rozpoczęty okres nie podlegają zwrotowi, chyba że strony ustalą inaczej.</li>
      <li>Usługodawca może zablokować konto w razie rażącego naruszenia Regulaminu, po bezskutecznym wezwaniu do zaprzestania naruszeń.</li>
    </ol>
    <h2>§8. Postanowienia końcowe</h2>
    <ol>
      <li>Usługodawca może zmienić Regulamin z ważnych przyczyn, informując Klienta z co najmniej 14-dniowym wyprzedzeniem.</li>
      <li>W sprawach nieuregulowanych stosuje się prawo polskie. Spory rozstrzyga sąd właściwy dla siedziby Usługodawcy.</li>
    </ol>
  </LegalPage>;
}
