"use client";

import { useState } from "react";
import { errorText } from "@/lib/ui/error-text.mjs";
import { TRIAL_ANSWERS, TRIAL_ANSWERS_NOTE, TRIAL_DAYS } from "@/lib/ai/allowance-view.mjs";

export type TrialStatus = { status: "available" | "active" | "used" | "has_plan" | "unavailable"; endsAt: string | null };

const formatEnd = (value: string) => new Intl.DateTimeFormat("pl-PL", { dateStyle: "long", timeStyle: "short" }).format(new Date(value));

const NOTES: Record<Exclude<TrialStatus["status"], "available" | "active">, string> = {
  used: "Okres próbny został już wykorzystany. Zamów plan, żeby asystent znów odpisywał klientom.",
  has_plan: "Masz aktywny plan, więc okres próbny nie jest potrzebny.",
  unavailable: "Okres próbny jest dostępny dla właściciela firmy, który nie ma jeszcze planu ani indywidualnych ustawień konta.",
};

export default function TrialCard({ initial, features, needsProfile }: { initial: TrialStatus; features: string[]; needsProfile: boolean }) {
  const [trial, setTrial] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function start() {
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/plans/trial", { method: "POST" });
      const payload = await response.json();
      if (!response.ok) {
        if (payload.code === "trial_used") setTrial({ status: "used", endsAt: null });
        if (payload.code === "has_plan") setTrial({ status: "has_plan", endsAt: null });
        if (payload.code === "trial_unavailable" || payload.code === "not_owner") setTrial({ status: "unavailable", endsAt: null });
        throw new Error(payload.error || "Nie udało się uruchomić okresu próbnego.");
      }
      setTrial({ status: "active", endsAt: payload.endsAt });
      // A full reload re-evaluates feature access in the navigation.
      window.location.assign(needsProfile ? "/onboarding" : "/");
    } catch (cause) {
      setError(errorText(cause, "Nie udało się uruchomić okresu próbnego."));
      setBusy(false);
    }
  }

  const dimmed = trial.status !== "available" && trial.status !== "active";
  return <article className={`plan-card plan-trial ${dimmed ? "plan-dimmed" : ""}`} aria-labelledby="trial-title">
    <h2 id="trial-title">{TRIAL_DAYS} dni za darmo<span className="ws-pill accent">Na start</span></h2>
    <p className="plan-price">0 zł</p>
    <p className="plan-description">Wszystkie funkcje przez {TRIAL_DAYS} dni dla Ciebie i Twojego zespołu. Bez karty. Potem wybierasz plan albo nic nie płacisz.</p>
    {features.length > 0 && <ul><li><strong>Około {TRIAL_ANSWERS} odpowiedzi AI na całą próbę</strong>: {TRIAL_ANSWERS_NOTE}</li>{features.map(feature => <li key={feature}>{feature}</li>)}</ul>}
    {trial.status === "available" && <button type="button" className="primary-button" disabled={busy} onClick={start}>{busy ? "Uruchamiam…" : `Zacznij ${TRIAL_DAYS} dni za darmo`}</button>}
    {trial.status === "active" && trial.endsAt && <p className="plan-trial-active" role="status">Okres próbny aktywny do {formatEnd(trial.endsAt)}.</p>}
    {dimmed && <p className="plan-trial-note">{NOTES[trial.status as keyof typeof NOTES]}</p>}
    {error && <p className="form-message error" role="alert">{error}</p>}
  </article>;
}
