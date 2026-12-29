"use client";

import { useCallback, useEffect, useState } from "react";
import { Flow } from "@/app/integrations/integration-card";
import { errorText } from "@/lib/ui/error-text.mjs";

type Diagnosis = { verdict: "ok" | "partial_permissions" | "missing_permissions" | "not_linked" | "no_pages" | "not_connected" | "token_invalid"; missingPermissions?: string[]; pages?: { name: string; instagram: string | null }[] };

const FIX: Record<string, { title: string; steps: string[] }> = {
  missing_permissions: {
    title: "Meta nie dała dostępu do Instagrama",
    steps: [
      "Kliknij „Połącz ponownie” przy Facebook i Instagram.",
      "W oknie Meta kliknij „Edytuj dostęp” i zaznacz swoje konto Instagram, nie tylko stronę.",
      "Zostaw włączone wszystkie uprawnienia i zakończ.",
      "Jeśli konta Instagram nie ma na liście, najpierw połącz je ze stroną (punkt niżej).",
    ],
  },
  not_linked: {
    title: "Twoja strona na Facebooku nie ma połączonego Instagrama",
    steps: [
      "W aplikacji Instagram: Ustawienia → Typ konta i narzędzia → Przełącz na konto profesjonalne (Firma lub Twórca).",
      "Na Facebooku otwórz swoją stronę → Ustawienia → Połączone konta → Instagram → Połącz konto.",
      "Wróć tutaj i kliknij „Połącz ponownie” przy Facebook i Instagram, zaznaczając konto Instagram.",
    ],
  },
  no_pages: {
    title: "Meta nie zwróciła żadnej strony",
    steps: [
      "Musisz być administratorem strony firmowej na Facebooku (pełna kontrola).",
      "Kliknij „Połącz ponownie” i w oknie Meta zaznacz swoją stronę oraz konto Instagram.",
    ],
  },
  token_invalid: {
    title: "Połączenie z Meta wygasło",
    steps: ["Kliknij „Połącz ponownie” przy Facebook i Instagram."],
  },
};

export default function InstagramStatus({ linkedUsername }: { linkedUsername: string | null }) {
  const [diagnosis, setDiagnosis] = useState<Diagnosis | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const check = useCallback(async () => {
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/integrations/meta/diagnose", { cache: "no-store" });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Nie udało się sprawdzić Instagrama.");
      setDiagnosis(result);
    } catch (cause) {
      setError(errorText(cause, "Nie udało się sprawdzić Instagrama."));
    } finally { setBusy(false); }
  }, []);

  // Bez połączonego konta od razu sprawdzamy u Meta, co jest nie tak.
  useEffect(() => { if (!linkedUsername) void check(); }, [linkedUsername, check]);

  const linked = diagnosis?.pages?.find(page => page.instagram)?.instagram || linkedUsername;
  const fix = diagnosis && FIX[diagnosis.verdict];
  const ok = diagnosis ? diagnosis.verdict === "ok" || diagnosis.verdict === "partial_permissions" : Boolean(linkedUsername);

  return <div className={`instagram-status${ok ? " is-ok" : fix ? " is-problem" : ""}`} aria-live="polite">
    <div className="instagram-status-head">
      <strong>Instagram</strong>
      <span>{busy ? "Sprawdzam u Meta…" : ok ? `Połączony: @${linked}` : fix ? "Niepołączony" : "Nie sprawdzono"}</span>
      <button type="button" className="text-button" disabled={busy} onClick={() => void check()}>{busy ? "Sprawdzam…" : "Sprawdź ponownie"}</button>
    </div>
    {error && <p className="instagram-status-error" role="alert">{error}</p>}
    {ok && diagnosis?.verdict === "partial_permissions" && <p>Publikacja i odbiór działają częściowo — brakuje uprawnień: {diagnosis.missingPermissions?.join(", ")}. Połącz ponownie i zostaw włączone wszystkie zgody.</p>}
    {ok && diagnosis?.verdict !== "partial_permissions" && <p>Posty mogą iść na Instagram, a komentarze trafiają do Skrzynki.</p>}
    {fix && <>
      <p className="instagram-status-title">{fix.title}. Jak to naprawić:</p>
      <Flow label="Jak naprawić Instagram" steps={fix.steps.map(step => ({ title: step }))} />
    </>}
  </div>;
}
