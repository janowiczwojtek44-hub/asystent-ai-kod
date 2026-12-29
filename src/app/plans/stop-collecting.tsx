"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useConfirm } from "@/app/use-confirm";
import { errorText } from "@/lib/ui/error-text.mjs";

/** Po końcu próby wiadomości przychodzą jeszcze 30 dni. Kto tego nie chce, zatrzymuje to jednym przyciskiem. */
export default function StopCollecting() {
  const router = useRouter(), [ask, confirmDialog] = useConfirm();
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  async function stop() {
    if (!await ask("Przestać odbierać nowe wiadomości? To, co już jest w skrzynce, zostaje. Odbieranie wróci razem z planem.")) return;
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/plans/collecting", { method: "DELETE" });
      if (!response.ok) throw new Error((await response.json()).error);
      router.refresh();
    } catch (cause) { setError(errorText(cause, "Nie udało się tego zapisać.")); }
    setBusy(false);
  }
  return <><button type="button" className="text-button" disabled={busy} onClick={() => void stop()}>{busy ? "Zapisuję…" : "Przestań odbierać wiadomości"}</button>
    {error && <p className="form-message error" role="alert">{error}</p>}{confirmDialog}</>;
}
