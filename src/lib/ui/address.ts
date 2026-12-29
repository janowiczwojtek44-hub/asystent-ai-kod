/**
 * Porządkuje adres strony bez przeładowania. Next.js przejmuje historię przeglądarki dopiero po pierwszych efektach,
 * a wpis bez jego danych psuje przycisk „Wstecz” (zmienia się adres, ekran zostaje). Dlatego czekamy do następnego zadania.
 */
export function tidyAddress(change: (url: URL) => void) {
  setTimeout(() => {
    const url = new URL(window.location.href), before = url.href;
    change(url);
    if (url.href !== before) window.history.replaceState(null, "", url);
  }, 0);
}
