/** Przewodnik jest jeden na ekranie, a uruchamia go kilka miejsc: menu „Pomoc”, Start, strona Pomoc. */
export const TOUR_EVENT = "asystent:przewodnik";

/** Krótki spacer po aplikacji od początku. */
export function startTour() {
  window.dispatchEvent(new CustomEvent(TOUR_EVENT));
}
/** Prowadzi przez jedno zadanie: otwiera ekran i podświetla, co kliknąć. */
export function startTask(key: string) {
  window.dispatchEvent(new CustomEvent(TOUR_EVENT, { detail: key }));
}
