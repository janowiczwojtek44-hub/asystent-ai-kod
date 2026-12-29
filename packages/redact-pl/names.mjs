// Imiona i nazwiska w zwykłym polskim tekście. Bez modelu i bez zależności: słownik imion, reguły odmiany i kontekst.
// Imię z wielkiej litery wystarcza samo. Słowa dwuznaczne („Róża”, „Kuba”, „Ani”) maskujemy tylko tam, gdzie na pewno chodzi o osobę.

const words = text => text.trim().split(/\s+/);
const cap = word => word[0].toLocaleUpperCase("pl") + word.slice(1).toLocaleLowerCase("pl");

const FEMALE = words(`
Anna Maria Katarzyna Małgorzata Agnieszka Barbara Krystyna Ewa Elżbieta Zofia Teresa Magdalena Joanna Janina Monika Danuta Jadwiga Aleksandra Halina Irena Beata Marta Dorota Helena
Karolina Grażyna Jolanta Iwona Marianna Natalia Justyna Renata Alicja Urszula Paulina Bożena Hanna Wiktoria Kinga Julia Weronika Patrycja Sylwia Stanisława Kamila Ewelina Izabela Izabella
Marzena Aneta Wiesława Genowefa Klaudia Edyta Dominika Martyna Gabriela Agata Emilia Lucyna Oliwia Zuzanna Amelia Lena Maja Laura Nadia Nina Pola Liliana Antonina Michalina Milena Angelika
Adrianna Daria Diana Eliza Ilona Lidia Luiza Malwina Mirosława Olga Regina Roksana Sandra Sara Stefania Kazimiera Bogumiła Bogusława Bogna Zdzisława Czesława Władysława Wanda Felicja Łucja
Cecylia Celina Blanka Bianka Nikola Kornelia Marcelina Matylda Jagoda Kalina Róża Malina Nadzieja Iga Ida Ada Kaja Gaja Marika Arleta Aldona Wioletta Wioleta Violetta Żaneta Bernadeta
Bernadetta Bronisława Eugenia Leokadia Henryka Honorata Jowita Judyta Józefa Ludwika Otylia Rozalia Sabina Seweryna Tamara Teodora Walentyna Wiera Greta Estera Elena Inga Klara Adela Aurelia
Sonia Nela Mila Paula Mariola Dagmara Marlena Karina Anita Julita Ksenia Lilianna Brygida Marzanna Marcela Ryszarda Melania Natasza Olimpia Oktawia Irmina Faustyna Liwia Rita Tekla Waleria Wanessa Żaklina Zyta Zoja Konstancja Kamilla Apolonia Eleonora Franciszka Jana Oksana Olena Svitlana Switłana Tatiana Tetiana Iryna Halyna Ludmiła Larysa Anastazja Anastasiia Kateryna Oleksandra
Viktoriia Mariia Nataliia Yuliia Valentyna Nadiya
Ania Anka Andzia Kasia Kaśka Gosia Małgosia Gośka Aga Agusia Basia Baśka Krysia Kryśka Ela Elka Zosia Zośka Tereska Magda Madzia Asia Aśka Joasia Janka Monia Danka Danusia Jadzia Ola Olka
Halinka Hala Irenka Beatka Martusia Dorotka Hela Karola Karolinka Grażynka Jola Jolka Iwonka Natalka Justynka Justysia Renia Ala Alka Ula Ulka Paulinka Bożenka Hania Hanka Julka Weronka Wera
Stasia Ewelinka Ewka Iza Izka Marzenka Anetka Wiesia Genia Gienia Gabrysia Agatka Emilka Oliwka Zuzia Zuza Amelka Majka Laurka Nadzia Lila Lilka Tosia Misia Lidka Mirka Kazia Bogusia Zdzisia
Czesia Marysia Maryśka Marylka Mania Jagna Jagienka Tola Lusia Rozalka Wiola Wiolka Patka Klaudynka Domka Marcysia`);

const MALE = words(`
Jan Andrzej Piotr Krzysztof Stanisław Tomasz Paweł Józef Marcin Marek Michał Grzegorz Jerzy Tadeusz Adam Łukasz Zbigniew Ryszard Dariusz Henryk Mariusz Kazimierz Wojciech Robert Mateusz
Marian Rafał Jacek Janusz Mirosław Maciej Sławomir Jarosław Kamil Wiesław Roman Władysław Jakub Artur Zdzisław Edward Mieczysław Damian Dawid Przemysław Sebastian Czesław Leszek Daniel
Waldemar Bartosz Bartłomiej Karol Adrian Patryk Szymon Kacper Filip Antoni Aleksander Franciszek Mikołaj Hubert Dominik Wiktor Bogdan Bogusław Stefan Eugeniusz Zygmunt Zenon Witold Lech
Konrad Krystian Arkadiusz Radosław Cezary Igor Ireneusz Julian Juliusz Kajetan Leon Leonard Ludwik Maksymilian Marceli Marcel Miłosz Norbert Olaf Oliwier Oliver Oskar Remigiusz Roland Seweryn
Sylwester Tobiasz Tymoteusz Tymon Wacław Walenty Wincenty Włodzimierz Zachary Ziemowit Borys Błażej Bolesław Bronisław Bruno Dorian Emil Ernest Eryk Fabian Feliks Gabriel Gerard Gustaw Ignacy
Jeremi Joachim Klaudiusz Kornel Ksawery Lucjan Natan Nikodem Albert Alan Aleks Alojzy Edmund Edwin Bernard Benedykt Beniamin Alfred Longin Mieszko Rudolf Teodor Tytus Lesław Bogumił Jędrzej Romuald Florian Cyprian Szczepan Samuel Wawrzyniec Wilhelm Olgierd Rajmund Sergiusz Gracjan Hieronim Klemens Konstanty Maurycy Leopold
Erwin Fryderyk Eligiusz Miron Nataniel Kasper Kewin Oleksandr
Serhii Serhij Andrii Andrij Dmytro Volodymyr Wołodymyr Mykola Ivan Iwan Yurii Jurij Vitalii Witalij Vasyl Wasyl Oleh Oleg Ihor Bohdan Maksym Denys Artem Viktor Taras Mykhailo Pavlo Petro
Yevhen Ruslan Anton Nazar Ostap
Janek Jaś Jasiek Jasio Piotrek Piotruś Krzysiek Krzyś Staszek Stasiek Staś Tomek Pawełek Józek Marcinek Michałek Grzesiek Grześ Jurek Tadek Tadzik Tadzio Adaś Łukaszek Zbyszek Rysiek Rysio
Darek Heniek Henio Kazik Wojtek Wojtuś Mati Rafałek Mirek Maciek Maciuś Sławek Jarek Wiesiek Romek Władek Kuba Kubuś Zdzisiek Edek Mietek Przemek Seba Czesiek Waldek Bartek Karolek Szymek
Kacperek Filipek Antek Antoś Olek Alek Franek Franio Boguś Stefek Gienek Zenek Witek Arek Radek Czarek Igorek Irek Julek Leoś Maks Max Remik Tymek Wacek Włodek Bolek Bronek Felek Gabryś
Gustek Ignaś Lucek`);

/** Końcówka celownika i miejscownika: Marta → Marcie, Monika → Monice, Robert → Robercie, Artur → Arturze. */
function softened(stem) {
  const last = stem.at(-1), rest = stem.slice(0, -1);
  if (stem.endsWith("st")) return `${stem.slice(0, -2)}ście`;
  return { k: `${rest}ce`, g: `${rest}dze`, t: `${rest}cie`, d: `${rest}dzie`, r: `${rest}rze`, ł: `${rest}le` }[last] || `${stem}ie`;
}
function female(name) {
  const stem = name.slice(0, -1), last = stem.at(-1);
  const rest = [`${stem}ę`, `${stem}ą`, `${stem}o`];
  if (last === "i") return [name, stem, `${stem}i`, ...rest, `${stem}u`];
  if (last === "j") return [name, /[aeiouyó]j$/i.test(stem) ? `${stem.slice(0, -1)}i` : `${stem}i`, ...rest, `${stem}u`];
  if (last === "l") return [name, `${stem}i`, ...rest, `${stem}u`];
  return [name, `${stem}${last === "k" || last === "g" ? "i" : "y"}`, softened(stem), ...rest];
}
function male(name) {
  const endings = (stem, instrumental, last) => [name, `${stem}a`, `${stem}owi`, `${stem}${instrumental}`, last];
  if (name.endsWith("a")) return female(name);
  if (name.endsWith("y") || name.endsWith("i")) { const stem = /li$|y$/.test(name) ? name.slice(0, -1) : name; return [name, `${stem}ego`, `${stem}emu`, `${name}m`]; }
  if (name.endsWith("ko")) return endings(name.slice(0, -1), "iem", `${name.slice(0, -1)}u`);
  if (name.endsWith("io")) return endings(name.slice(0, -1), "em", `${name.slice(0, -1)}u`);
  if (name.endsWith("o")) return endings(name.slice(0, -1), "em", softened(name.slice(0, -1)));
  if (name.endsWith("ek")) {
    // Krzysiek → Krzyśka, Heniek → Heńka, Maciek → Maćka, a Marek → Marka.
    const stem = `${name.slice(0, -2).replace(/(s|n|c|z)i$/, letter => ({ s: "ś", n: "ń", c: "ć", z: "ź" })[letter[0]])}k`;
    return endings(stem, "iem", `${stem}u`);
  }
  if (name.endsWith("ś")) { const stem = `${name.slice(0, -1)}si`; return endings(stem, "em", `${stem}u`); }
  const stem = name.endsWith("eł") ? `${name.slice(0, -2)}ł` : name.endsWith("niec") ? `${name.slice(0, -4)}ńc` : /^(Aleksander|Kacper)$/.test(name) ? `${name.slice(0, -2)}r` : name;
  if (/[kg]$/.test(stem)) return endings(stem, "iem", `${stem}u`);
  return endings(stem, "em", /(sz|cz|rz|[żjlch])$/.test(stem) ? `${stem}u` : softened(stem));
}

/** Każda odmieniona forma → imiona, od których pochodzi: „Kamila” to Kamila albo (dla) Kamila. */
const READINGS = new Map();
for (const [names, inflect] of [[FEMALE, female], [MALE, male]]) for (const name of names) for (const form of new Set(inflect(name))) READINGS.set(form, [...(READINGS.get(form) || []), { name, female: inflect === female }]);
/** Każda odmieniona forma → imię w mianowniku. */
const FORMS = new Map([...READINGS].map(([form, [first]]) => [form, first.name]));
/** Imiona, które są też zwykłymi słowami: kwiaciarnia sprzedaje róże, klub robi sylwestra, a pensjonat ma taras. */
const AMBIGUOUS_NAMES = new Set(words("Róża Kalina Malina Jagoda Nadzieja Oliwka Laurka Mania Misia Pola Hala Kuba Sylwester Lech Max Maks Taras Mila Lila Patka Domka"));
const AMBIGUOUS_FORMS = new Set(words("Ani Mają Maju Marka Arka Marzenie Wierze Antonim Uli Lenie Witka Jacka Franka Franku Frankiem Czarka"));
/** Pisane małą literą rozpoznajemy tylko imiona w mianowniku i wołaczu, dłuższe niż trzy litery i bez drugiego znaczenia. */
const LOWERCASE = new Set([...FEMALE, ...MALE].flatMap(name => [name, ...(/[ij]a$|la$/.test(name) ? [`${name.slice(0, -1)}u`] : name.endsWith("ek") ? [male(name).at(-1)] : [])])
  .filter(form => form.length > 3 && !AMBIGUOUS_NAMES.has(FORMS.get(form) || form) && !AMBIGUOUS_FORMS.has(form)).map(form => form.toLocaleLowerCase("pl")).filter(form => !["marek", "maja", "jana"].includes(form)));

const SURNAMES = words(`
Nowak Kowalski Wiśniewski Wójcik Kowalczyk Kamiński Lewandowski Zieliński Szymański Woźniak Dąbrowski Kozłowski Mazur Jankowski Kwiatkowski Wojciechowski Krawczyk Kaczmarek Piotrowski Grabowski
Pawłowski Michalski Nowakowski Jabłoński Majewski Olszewski Stępień Jaworski Malinowski Dudek Adamczyk Pawlak Nowicki Górski Witkowski Rutkowski Walczak Michalak Szewczyk Ostrowski Tomaszewski
Pietrzak Zalewski Wróblewski Marciniak Jasiński Zawadzki Jakubowski Sadowski Borkowski Czarnecki Sawicki Chmielewski Sokołowski Urbański Kubiak Maciejewski Szczepański Kucharski Kalinowski
Mazurek Wysocki Kołodziej Adamski Kaźmierczak Sobczak Czerwiński Andrzejewski Cieślak Głowacki Sikorski Zakrzewski Kołodziejczyk Gajewski Krajewski Szymczak Szulc Laskowski Baranowski Brzeziński
Makowski Przybylski Ziółkowski Kaczmarczyk Domański Nowacki Borowski Błaszczyk Chojnacki Ciesielski Szczepaniak Wesołowski Górecki Leszczyński Lipiński Kowalewski Urbaniak Andrzejczak
Mikołajczyk Bednarek Czajkowski Tomczak Markowski Wierzbicki Nawrocki Dobrowolski Mikołajczak Stachowiak Orłowski Banaś Kuczyński Olejniczak Grzelak Łuczak Ratajczak Wasilewski Janik Stasiak
Klimek Bielecki Cybulski Matusiak Małecki Bielawski Rogowski Janicki Lisowski Madej Sosnowski Janiszewski Milewski Stankiewicz Bednarczyk Murawski Kaczyński Janowicz Mazurkiewicz Rogalski
Kasprzak Jasiński Witczak Marczak Kosiński Gołębiowski Sobolewski Zawada Socha Skowroński`);
/** Nazwiska, które są też zwykłymi słowami. Liczą się tylko tuż po imieniu. */
const COMMON_SURNAMES = words("Zając Król Wieczorek Wróbel Sikora Baran Duda Bąk Wilk Lis Mróz Mucha Musiał Kruk Kozieł Konieczny Kurek Pająk Żak Sowa Kot Polak Rybak Drozd Owczarek Kania Kozak Krupa Gajda Kopeć Skiba Kujawa");
function surnameForms(name) {
  if (/(sk|ck|dzk)i$/.test(name)) { const stem = name.slice(0, -1); return [name, `${stem}a`, `${stem}ą`, ...["iego", "iemu", "im", "iej", "ich", "imi"].map(end => stem + end), `${stem.slice(0, -1)}cy`]; }
  if (name.endsWith("a")) return female(name);
  const stem = name.endsWith("ek") ? `${name.slice(0, -2)}k` : name.replace(/ń$/, "ni"), hard = /[kg]$/.test(stem);
  return [name, `${stem}a`, `${stem}owi`, `${stem}${hard ? "iem" : "em"}`, `${stem}u`, `${stem}ów`, `${stem}owie`, `${stem}owa`, `${stem}ami`];
}
const KNOWN_SURNAMES = new Set(SURNAMES.flatMap(surnameForms)), ANY_SURNAMES = new Set([...KNOWN_SURNAMES, ...COMMON_SURNAMES.flatMap(surnameForms)]);
const STRONG_SUFFIX = /\p{L}{2}(?:(?:s|c|dz)k(?:i|a|ą|iego|iemu|im|iej|ich|imi)|(?:s|c|dz)cy|[oei]wicz(?:a|owi|em|u|ów|owie)?|cz[ya]k(?:a|owi|iem|u|ów|owie)?|(?:e|ie)nko|cz?uk(?:a|owi|iem|u)?)$/iu;
const SOFT_SUFFIX = /\p{L}{2}(?:ak|ek|ik|yk|uk|arz|orz|asz|iec|ień|oń|yn|ów)(?:a|owi|iem|em|u)?$/iu;
const surnameLike = word => ANY_SURNAMES.has(cap(word)) || STRONG_SUFFIX.test(word);

/** Słowa z wielkiej litery, które stoją obok imienia, ale nim nie są. */
const NOT_NAMES = new Set(words(`
Pozdrawiam Pozdrawiamy Pozdrowienia Dziękuję Dziękujemy Dzięki Proszę Poproszę Prosimy Prośba Dzień Dobry Witam Witamy Witaj Cześć Hej Halo Czy Chciałbym Chciałabym Chciałem Chciałam Chcę Chcemy Jestem Jesteśmy
Mam Mamy Jak Jaki Jaka Jakie Ile Kiedy Gdzie Co Kto Bardzo Może Można Mogę Mogłabym Mógłbym Możemy Będę Będziemy Potrzebuję Potrzebujemy Szukam Szukamy Interesuje Interesują Życzę Serdecznie Ciepło Miłego
Super Tak Nie To Ten Ta Te Tu Ja My Ty On Ona Oni Pan Pani Państwo Tel Telefon Nr Numer Email Mail Adres Ul Ulica Termin Wolny Wolna Wolne Pracownia Cena Wizyta Rezerwacja Zamówienie Oferta Umowa Faktura Klient Klientka
Poniedziałek Wtorek Środa Środę Czwartek Piątek Sobota Sobotę Niedziela Niedzielę Styczeń Luty Marzec Kwiecień Maj Czerwiec Lipiec Sierpień Wrzesień Październik Listopad Grudzień
Firma Salon Studio Hotel Restauracja Klub Sklep Zespół Biuro Gabinet Szkoła Pokój Pokoju Domek Apartament Mama Tata Żona Mąż Córka Syn Facebook Instagram Messenger Whatsapp Google Gmail`));
const ROLE = /^(?:doktor|dr|lek|profesor|prof|mgr|inż|prezes|dyrektor|kierowni|mecenas|magist|inżynier|redaktor|sędzi|ordynator|młod|boż|bóg|bog|burmistrz|wójt|ksiądz|księ|trener|instruktor|konsultant|fryzjer|kosmetycz|właściciel|menedżer|manager|dom|nauczyciel|wychowaw|psycholog|weterynarz|położn|pielęgniar|stomatolog|dentyst|recepcj|kierowc|architekt|mam|tat)/iu;
const TITLE = /^(?:pan|pani|pana|panu|panem|panie|panią|panno|p)$/iu, COUPLE = /^państw(?:o|a|u|em)$/iu, SAINT = /^(?:św|święt\p{L}*)$/iu;
/** Miejscowości, które zaczynają się jak imię. */
const TOWN = /^Kazimierz\p{L}{0,3}\s(?:Doln|Biskup|Wielk)/u;
/** Po tych zwrotach ktoś podaje, jak się nazywa: nazwisko może być rzadkie, obce albo zapisane małą literą. */
const INTRO = /(?<!\p{L})(?:nazywam\s+się|mam\s+na\s+imię|na\s+imię\s+mi|na\s+nazwisko|imię\s+i\s+nazwisko|nazwisko\s+i\s+imię|(?:imię|nazwisko|klient|klientka|pacjent|pacjentka|gość|odbiorca|zamawiający|zamawiająca|osoba\s+kontaktowa)(?=\s*:))\s*[:–-]?\s*/giu;
/** Te zwroty częściej wprowadzają coś innego („z tej strony mama Oli”), więc wymagają imienia ze słownika albo wielkiej litery. */
const SOFT_INTRO = /(?<!\p{L})(?:z\s+tej\s+strony|mówi|pisze|podpisano|podpisana|podpisany)\s*[:,–-]?\s*/giu;
const CLOSING = /(?<!\p{L})(?:pozdrawiam|pozdrowienia|pozdro|pzdr|z\s+poważaniem|z\s+wyrazami\s+szacunku|ściskam|miłego\s+dnia|dobrego\s+dnia|dziękuję|dziękujemy|dzięki)(?:\s+(?:serdecznie|ciepło|gorąco|mocno|bardzo|pięknie|i|z\s+góry|pozdrawiam))*[\s,.!–-]+/giu;
/** Małą literą po „nazywam się Anna …”: to już dalszy ciąg zdania, a nie nazwisko. */
const SMALL = new Set(words("i a z w we na do od o u po za ze że się to nie już jak jest jestem mam czy oraz ale bo proszę poproszę chcę chciałbym chciałabym chciałam chciałem szukam potrzebuję dziękuję pozdrawiam mama tata mąż żona córka syn klient klientka osoba właściciel właścicielka tel telefon numer mail"));

/** Po tych słowach stoi osoba, nawet gdy jej imię jest też zwykłym słowem: „Hej Maju!”, „Dziękujemy, Różo”. */
const GREETED = /(?<!\p{L})(?:(hej(?:ka)?|cześć|witaj|siema|dzięki)|dzień dobry|dobry wieczór|witamy?|dziękuję|dziękujemy|do zobaczenia|do usłyszenia)(,?)[ \t]+$/iu;

/** Człony obcych nazwisk pisane małą literą: van Gogh, de Silva, al Farsi. */
const PARTICLE = /^(?:van|von|de|da|di|del|der|den|el|al|bin|ibn|la|le)$/i;

const isCap = word => /^\p{Lu}/u.test(word), allCaps = word => word.length > 1 && word === word.toLocaleUpperCase("pl");
const nameOf = word => { const form = FORMS.get(cap(word)); return form && !AMBIGUOUS_NAMES.has(form) && !AMBIGUOUS_FORMS.has(cap(word)) ? form : ""; };
const anyName = word => FORMS.get(cap(word)) || "";

/** Wszystkie odmienione formy podanego imienia albo nazwiska, np. nadawcy z nagłówka maila. */
export function inflectName(word) {
  const form = cap(String(word || ""));
  if (AMBIGUOUS_NAMES.has(form)) return [form];
  const forms = FEMALE.includes(form) ? female(form) : MALE.includes(form) ? male(form) : ANY_SURNAMES.has(form) || STRONG_SUFFIX.test(form) || SOFT_SUFFIX.test(form) ? surnameForms(/(sk|ck|dzk)a$/.test(form) ? `${form.slice(0, -1)}i` : form) : [form];
  return forms.filter(item => !AMBIGUOUS_FORMS.has(item) || item === form);
}

/** Wołacz: Anno, Mario, ale Kasiu, Olu, Maju; Piotrze, Marku. Imiona na -y, -i oraz obce na -o i -iia zostają bez zmian. */
function vocative(name) {
  if (/[yix]$|[^ki]o$|i[iy]a$/.test(name)) return name;
  if (name.endsWith("a")) return name.slice(0, -1) + (/[szc]ia$|^.{1,3}nia$|^.{1,2}[jl]a$|^Wiola$/.test(name) && name !== "Ksenia" ? "u" : "o");
  return male(name).at(-1);
}
/** Nazwisko mężczyzny w innym przypadku niż mianownik: Kowalskiego, Nowaka, Wójcikowi. */
const BENT_SURNAME = /(?:ego|emu|owi|em|(?:[aeiy]k|cz|rz)a)$/iu;

/** Jak zwrócić się do tej osoby po imieniu: { call: „Anno”, female }. null, gdy imienia nie ma w słowniku albo nie wiadomo, czyje jest. */
export function addressOf(person) {
  const parts = String(person || "").trim().split(/\s+/), form = parts[0] ? cap(parts[0]) : "", surname = parts.length > 1 ? parts.at(-1) : "";
  const readings = READINGS.get(form) || [], asIs = readings.find(item => item.name === form), other = readings.find(item => item.female !== (asIs || readings[0]).female);
  // „Kamila Nowak” to Kamila, „Kamila Nowaka” to Kamil, a samo „Kamila” może być jednym i drugim.
  const found = !other ? asIs || readings[0] : surname ? BENT_SURNAME.test(surname) ? other : asIs || readings[0] : null;
  return found ? { call: vocative(found.name), female: found.female } : null;
}

/** Słowo sprowadzone do postaci, w której da się je porównać: „Kasi”, „Kasię” i „Kasia” to ta sama osoba. */
export const baseName = word => (FORMS.get(cap(word)) || word).toLocaleLowerCase("pl");

/**
 * Miejsca, w których tekst mówi o konkretnej osobie: lista { start, end } bez zachodzenia na siebie.
 * `isKept(word)`: słowa, których nie ukrywamy, np. imiona pracowników, które i tak są w danych firmy.
 */
export function findPeople(text, isKept = () => false) {
  const value = String(text || ""), found = [];
  const tokens = [...value.matchAll(/\p{L}+(?:[-’'](?=\p{L})\p{L}+)*/gu)].map(match => ({ word: match[0], start: match.index, end: match.index + match[0].length }));
  // Wstawione już znaczniki, np. [EMAIL_1], nie są słowami.
  const open = tokens.filter(token => !(value[token.start - 1] === "[" && /^_\d+\]/.test(value.slice(token.end, token.end + 6))));
  const gap = index => value.slice(open[index].end, open[index + 1]?.start ?? open[index].end);
  const joined = index => index >= 0 && index + 1 < open.length && /^[ \t\u00a0]{1,3}$/.test(gap(index));
  const closes = index => { const after = value.slice(open[index].end, open[index].end + 2); return after === "" || /^\s*(?:$|[\n\r,.;:!?)–-])/.test(after); };
  const add = (from, to) => { const list = open.slice(from, to + 1).map(token => token.word); if (from <= to && !list.every(word => isKept(word))) found.push({ start: open[from].start, end: open[to].end }); };
  /** Kolejne wyrazy imienia i nazwiska: „Anna” → „Anna Maria Nowak-Kowalska”, „Kasia W.” */
  const extend = index => {
    let last = index;
    for (let step = 0; step < 3 && joined(last); step++) {
      const { word } = open[last + 1];
      if (PARTICLE.test(word) && joined(last + 1) && isCap(open[last + 2].word) && !NOT_NAMES.has(cap(open[last + 2].word))) { last += 2; continue; }
      if (!isCap(word) || NOT_NAMES.has(cap(word)) || ROLE.test(word)) break;
      if (word.length === 1 && value[open[last + 1].end] !== ".") break;
      // W tekście pisanym samymi wielkimi literami następne słowo nie musi być nazwiskiem.
      if (allCaps(word) && word.length > 1 && allCaps(open[last].word) && !surnameLike(word) && !anyName(word) && !closes(last + 1)) break;
      last++;
    }
    return last;
  };
  /** Czy tekst zwraca się tu do kogoś. „Dzień dobry, Róża czerwona ile kosztuje?” pyta o kwiat, a „Hej Róża!” i „Różo, dziękujemy” to osoba. */
  const addressed = index => {
    const { word, start, end } = open[index], name = anyName(word), called = name && vocative(name) === cap(word), greeting = GREETED.exec(value.slice(Math.max(0, start - 18), start));
    if (!name) return "";
    return (greeting ? called || closes(index) || Boolean(greeting[1] && !greeting[2]) : called && word !== name && value[end] === "," && /(?:^|[\n.!?])\s*$/.test(value.slice(Math.max(0, start - 6), start))) ? name : "";
  };
  const at = new Map(open.map((token, index) => [token.start, index])), indexAt = position => at.get(position) ?? -1;

  for (let index = 0; index < open.length; index++) {
    const { word, start } = open[index], before = open[index - 1]?.word || "", near = index > 0 && joined(index - 1);
    if (index > 0 && SAINT.test(before) && /^\.?\s{0,2}$/.test(gap(index - 1))) continue;
    // Pani Kowalska, pana Marka, p. Kasia, pani doktor Lis
    if ((TITLE.test(word) || COUPLE.test(word)) && index + 1 < open.length && (word.toLowerCase() === "p" ? /^\.\s{0,2}$/.test(gap(index)) : joined(index))) {
      let next = index + 1;
      if (ROLE.test(open[next].word) && !anyName(open[next].word)) { if (!joined(next)) continue; next++; }
      const person = open[next].word, known = anyName(person) && cap(person) !== "Ani" && cap(person) !== "Mają";
      if (known || (isCap(person) && person.length > 1 && !NOT_NAMES.has(cap(person)) && !ROLE.test(person) && (!COUPLE.test(word) || surnameLike(person) || SOFT_SUFFIX.test(person)))) { const last = extend(next); add(next, last); index = last; continue; }
    }
    if (isCap(word)) {
      if (TOWN.test(value.slice(start, start + 24))) { index++; continue; }
      const known = nameOf(word) || addressed(index), following = joined(index) ? open[index + 1].word : "";
      if (known ? !(known === "Maja" && /\d\.?\s*$/.test(value.slice(Math.max(0, start - 4), start))) : anyName(word) && isCap(following) && surnameLike(following)) {
        const last = extend(index), reversed = near && isCap(before) && !NOT_NAMES.has(cap(before)) && !ROLE.test(before) && (surnameLike(before) || SOFT_SUFFIX.test(before)) && !anyName(before);
        add(reversed ? index - 1 : index, last); index = last; continue;
      }
      if (KNOWN_SURNAMES.has(cap(word))) { add(index, index); continue; }
    } else {
      const small = cap(word), pair = joined(index) ? open[index + 1].word : "";
      if (FORMS.has(small) && pair && !isCap(pair) && surnameLike(pair) && !["piątek", "polak", "wieczorek"].includes(pair)) { add(index, index + 1); index++; continue; }
      if (LOWERCASE.has(word)) { add(index, index); continue; }
    }
  }

  for (const [pattern, strict] of [[INTRO, false], [SOFT_INTRO, true]]) for (const match of value.matchAll(pattern)) {
    const first = indexAt(match.index + match[0].length);
    if (first < 0) continue;
    const { word } = open[first], small = word.toLocaleLowerCase("pl");
    if (NOT_NAMES.has(cap(word)) || SMALL.has(small) || ROLE.test(word) || TITLE.test(word) || (strict && !isCap(word) && !LOWERCASE.has(small))) continue;
    let last = extend(first);
    // „nazywam się anna petrenko, …”
    if (last === first && !isCap(word) && joined(first)) { const next = open[first + 1].word; if (!SMALL.has(next.toLocaleLowerCase("pl")) && next.length > 2 && (surnameLike(next) || closes(first + 1))) last = first + 1; }
    add(first, last);
  }

  // Podpis: krótka linia z samym imieniem albo to, co stoi na końcu linii po „pozdrawiam”.
  let passed = 0;
  for (const line of value.matchAll(/[^\n\r]+/g)) {
    const inside = [];
    for (; passed < open.length && open[passed].end <= line.index + line[0].length; passed++) inside.push(passed);
    if (inside.length && inside.length <= 3 && /^[\s\p{L}’'.,:;()*_~–-]*$/u.test(line[0].replace(/[\p{Extended_Pictographic}\uFE0F]/gu, "")) && inside.some(index => anyName(open[index].word) && !["ani", "mają", "maju"].includes(open[index].word.toLocaleLowerCase("pl")))
      && inside.every(index => anyName(open[index].word) || surnameLike(open[index].word) || SOFT_SUFFIX.test(open[index].word) || (open[index].word.length === 1 && isCap(open[index].word)))) {
      // „Róże” ani „Malina” w pierwszej linii to jeszcze nie podpis.
      if (inside.some(index => nameOf(open[index].word)) || (inside.length > 1 && inside.slice(1).some(index => surnameLike(open[index].word))) || value.slice(0, line.index).trim()) add(inside[0], inside.at(-1));
    }
    for (const match of line[0].matchAll(CLOSING)) {
      const first = indexAt(line.index + match.index + match[0].length), rest = first < 0 ? [] : inside.filter(index => index >= first);
      if (!rest.length || rest.length > 3 || /\d|\[/.test(line[0].slice(match.index + match[0].length))) continue;
      const word = open[first].word;
      if (NOT_NAMES.has(cap(word)) || SMALL.has(word.toLocaleLowerCase("pl")) || ROLE.test(word) || !(isCap(word) || anyName(word))) continue;
      if (rest.every(index => isCap(open[index].word) || anyName(open[index].word) || surnameLike(open[index].word))) add(first, rest.at(-1));
    }
  }

  // Zachodzące na siebie znaleziska łączymy w jedno.
  return found.sort((left, right) => left.start - right.start || right.end - left.end)
    .reduce((list, item) => { const last = list.at(-1); if (last && item.start < last.end) last.end = Math.max(last.end, item.end); else list.push({ ...item }); return list; }, []);
}
