// Logo firmy: jeden plik na stronę rezerwacji, wizytę, ofertę, PDF i plakat. Bez dostępu do bazy, żeby dało się to sprawdzić testem.
export const LOGO_BUCKET = "organization-media";
export const MAX_LOGO_BYTES = 400_000;
/** Dłuższy bok po zmniejszeniu: starcza na ekran telefonu i na wydruk oferty. */
export const LOGO_SIDE = 400;

const FILE = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.(png|jpg)$/;

/** Plik, o który prosi adres /logo/<nazwa>. Nic poza nazwami nadanymi przez aplikację. */
export function logoFile(file) {
  const match = FILE.exec(String(file || ""));
  return match ? { name: `logo-${match[0]}`, type: match[2] === "png" ? "image/png" : "image/jpeg" } : null;
}

/** Adres logo na stronach: wgrany plik podajemy sami, wcześniejsze logo mogło być linkiem do strony firmy. */
export function logoHref(path, link = "") {
  const file = String(path || "").split("/logo-")[1];
  if (file && logoFile(file)) return `/logo/${file}`;
  return /^https:\/\//.test(link || "") ? link : "";
}

/** Rodzaj obrazka po pierwszych bajtach: nazwę i typ pliku da się podrobić. */
export function imageKind(bytes) {
  const starts = signature => signature.every((value, index) => bytes[index] === value);
  return starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) ? "png" : starts([0xff, 0xd8, 0xff]) ? "jpg" : null;
}

/**
 * Jak ułożyć logo, żeby było czytelne w jasnym i ciemnym motywie oraz na papierze.
 * Przezroczyste tracą puste brzegi i dostają tło: ciemne znaki białe, białe znaki prawie czarne.
 * Zwraca null, gdy na obrazku nic nie ma.
 */
export function logoLayout({ data, width, height }) {
  let left = width, top = height, right = -1, bottom = -1, clear = 0, weight = 0, light = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const at = (y * width + x) * 4, alpha = data[at + 3];
    if (alpha < 16) { clear++; continue; }
    left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
    weight += alpha; light += alpha * (0.2126 * data[at] + 0.7152 * data[at + 1] + 0.0722 * data[at + 2]) / 255;
  }
  if (right < 0) return null;
  if (clear / (width * height) < 0.02) return { box: { x: 0, y: 0, width, height }, background: "", square: false };
  const bright = light / weight > 0.8;
  return { box: { x: left, y: top, width: right - left + 1, height: bottom - top + 1 }, background: bright ? "#141417" : "#ffffff", square: bright };
}
