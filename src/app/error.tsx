"use client";

import DataError from "@/app/data-error";

/** Ekran na nieprzewidziany błąd dowolnej strony. Bez niego przeglądarka pokazałaby angielski komunikat. */
export default function PageError() {
  return <DataError title="Tej strony nie da się teraz otworzyć" message="To zwykle chwilowy problem. Twoje dane są bezpieczne, spróbuj ponownie za minutę." />;
}
