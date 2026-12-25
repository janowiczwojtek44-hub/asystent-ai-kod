// Zdjęcia oferty: pokoju, domku, usługi albo osoby. Bez dostępu do bazy, żeby dało się to sprawdzić testem.
export const MAX_PHOTOS = 12;
/** Dwa pliki na zdjęcie: mały na kartę i miniaturę, duży do oglądania. `quality` to jakość, od której zaczyna przeglądarka. */
export const PHOTO_SIZES = { large: { side: 1600, bytes: 700_000, quality: 0.8 }, small: { side: 640, bytes: 150_000, quality: 0.75 } };

const FILE = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(-s)?\.jpg$/;

/** Zdjęcie, o które prosi adres /zdjecie/<nazwa>. Nic poza nazwami nadanymi przez aplikację. */
export function photoFile(file) {
  const match = FILE.exec(String(file || ""));
  return match ? { id: match[1], small: Boolean(match[2]) } : null;
}
export const photoHref = (id, small = false) => `/zdjecie/${id}${small ? "-s" : ""}.jpg`;
export const photoPath = (organizationId, id, small = false) => `${organizationId}/oferta-${id}${small ? "-s" : ""}.jpg`;
/** Wszystkie pliki podanych zdjęć, do usunięcia. */
export const photoPaths = (organizationId, ids) => ids.flatMap(id => [photoPath(organizationId, id), photoPath(organizationId, id, true)]);

/** Wymiary z nagłówka pliku JPG albo null, gdy to nie jest JPG. Nazwę, typ i wymiary podane przez przeglądarkę da się podrobić. */
export function jpegSize(bytes) {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let at = 2;
  while (at + 3 < bytes.length) {
    if (bytes[at] !== 0xff) return null;
    const marker = bytes[at + 1];
    if (marker === 0xff) { at++; continue; }
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      if (at + 8 >= bytes.length) return null;
      const height = bytes[at + 5] * 256 + bytes[at + 6], width = bytes[at + 7] * 256 + bytes[at + 8];
      return width && height ? { width, height } : null;
    }
    // Obraz zaczyna się bez podanych wymiarów: plik jest uszkodzony.
    if (marker === 0xda || marker === 0xd9) return null;
    at += 2 + bytes[at + 2] * 256 + bytes[at + 3];
  }
  return null;
}

/** Wymiary po zmniejszeniu do dłuższego boku `side`. Małego zdjęcia nie powiększamy. */
export function fitInto(width, height, side) {
  const scale = Math.min(1, side / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}
