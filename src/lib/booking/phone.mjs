// Numery telefonów trzymamy w jednym formacie (E.164), żeby rozpoznać tego samego klienta.

/** "600 100 200", "0048 600-100-200" -> "+48600100200". Zwraca "", gdy to nie numer. */
export function normalizePhone(value) {
  const text = String(value ?? "").trim();
  if (!text || /[^\d\s()+\-./]/.test(text)) return "";
  const digits = text.replace(/\D/g, "");
  if (text.startsWith("+")) return /^[1-9]\d{7,14}$/.test(digits) ? `+${digits}` : "";
  if (digits.startsWith("00")) return /^[1-9]\d{7,14}$/.test(digits.slice(2)) ? `+${digits.slice(2)}` : "";
  if (digits.length === 9 && digits[0] !== "0") return `+48${digits}`;
  if (digits.length === 11 && digits.startsWith("48")) return `+${digits}`;
  return "";
}

/** "+48600100200" -> "600 100 200"; numery zagraniczne z kierunkowym. */
export function formatPhone(value) {
  const text = String(value ?? "");
  if (/^\+48\d{9}$/.test(text)) return text.slice(3).replace(/(\d{3})(?=\d)/g, "$1 ");
  if (!/^\+\d{8,15}$/.test(text)) return text;
  return `${text.slice(0, 3)} ${text.slice(3).replace(/(\d{3})(?=\d)/g, "$1 ")}`;
}
