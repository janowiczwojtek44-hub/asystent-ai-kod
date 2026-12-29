export const STATUS_LABELS: Record<string, string> = {
  szkic: "Zbieranie danych", do_zatwierdzenia: "Do zatwierdzenia", wyslana: "Wysłana", otwarta: "Otwarta przez klienta",
  zaakceptowana: "Zaakceptowana", odrzucona: "Odrzucona", wygasla: "Wygasła", wymaga_recznej_wyceny: "Wymaga ręcznej wyceny",
};
/** Bursztyn: czeka na Ciebie, niebieski: u klienta, zielony: przyjęta. */
export const STATUS_TONE: Record<string, string> = { do_zatwierdzenia: "wait", wymaga_recznej_wyceny: "wait", wyslana: "ready", otwarta: "ready", zaakceptowana: "ok" };
export const CHANNEL_LABELS: Record<string, string> = { manual: "Ręcznie", gmail: "Gmail", imap_email: "E-mail", other_email: "Outlook", messenger: "Messenger", instagram_dm: "Instagram", facebook_comments: "Komentarz FB", instagram_comments: "Komentarz IG" };
export const NEEDS_OWNER = ["do_zatwierdzenia", "wymaga_recznej_wyceny"];
