// Komunikatory i wyszukiwarki pobierają stronę, żeby pokazać podgląd linku. To nie jest otwarcie przez człowieka.
// „CUBOT” to marka telefonów, dlatego samo „bot” w nazwie nie wystarcza.
const PREVIEW = /(?<!cu)bot\b|crawler|spider|externalhit|preview|^whatsapp\/|embedly|slurp/i;

export const isLinkPreview = userAgent => !userAgent || PREVIEW.test(userAgent);
