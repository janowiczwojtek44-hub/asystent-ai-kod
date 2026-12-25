// Czy hasło jest na listach haseł, które wyciekły z innych stron (Have I Been Pwned, bezpłatnie).
// Hasło nie opuszcza przeglądarki: wysyłamy 5 pierwszych znaków jego skrótu, a pasujące końcówki porównujemy na miejscu.

export const LEAKED_PASSWORD = "To hasło jest na listach haseł, które wyciekły z innych stron, więc łatwo je odgadnąć. Ustaw inne.";

/** Gdy listy nie da się sprawdzić, przepuszczamy: awaria nie może nikomu zamknąć konta. */
export async function isLeakedPassword(password, fetchImpl = fetch) {
  try {
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-1", new TextEncoder().encode(password)));
    const hash = Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("").toUpperCase();
    const response = await fetchImpl("/api/public/leaked-password", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ prefix: hash.slice(0, 5) }) });
    if (!response.ok) return false;
    // Wiersz to „końcówka:liczba wycieków”. Zero mają wiersze dodane tylko dla zmylenia.
    return (await response.text()).split(/\r?\n/).some(line => { const [suffix, count] = line.split(":"); return suffix === hash.slice(5) && Number(count) > 0; });
  } catch { return false; }
}
