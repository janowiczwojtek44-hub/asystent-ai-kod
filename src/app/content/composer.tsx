"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { clearPendingIdempotencyKey, getOrCreatePendingIdempotencyKey } from "@/lib/integrations/pending-idempotency-key.mjs";
import { Skeleton, Switch, useToast } from "@/app/ui";
import PhotoPicker, { type PickedPhoto } from "@/app/content/photo-picker";
import { resizeForAi } from "@/lib/content/image-resize";
import { errorText } from "@/lib/ui/error-text.mjs";
import type { PostTopic } from "@/lib/knowledge/gaps-server";

type CompanyContext = {
  businessName: string;
  industry: string;
  description: string;
  offerings: string;
  prices: string;
  communicationStyle: string;
  website: string;
};

const platforms = ["Instagram", "Facebook"];
const goals = ["Przedstawienie oferty", "Pozyskanie zapytań", "Budowanie zaufania", "Edukacja klientów", "Informacja o nowości"];
const tones = ["Naturalny i przyjazny", "Profesjonalny", "Energetyczny", "Spokojny i rzeczowy"];

/** Po tylu minutach bez odpowiedzi poprzednia próba na pewno się urwała (np. zamknięta karta), więc zaczynamy od nowa. */
const STUCK_AFTER_MS = 3 * 60 * 1000;

export default function ContentComposer({ company, questions = [], aiEnabled, organizationId, onSaved }: { company: CompanyContext; /** O co pytali klienci: gotowe tematy. */ questions?: PostTopic[]; aiEnabled: boolean; organizationId: string; /** Zapisany szkic: stąd idzie się go opublikować albo zaplanować. */ onSaved: (id: string) => void }) {
  const [topic, setTopic] = useState("");
  const [photo, setPhoto] = useState<PickedPhoto | null>(null);
  const [platform, setPlatform] = useState(platforms[0]);
  const [goal, setGoal] = useState(goals[0]);
  const [tone, setTone] = useState(tones[0]);
  const [callToAction, setCallToAction] = useState("");
  const [includeEmoji, setIncludeEmoji] = useState(false);
  const [output, setOutput] = useState("");
  const [variants, setVariants] = useState<string[]>([]);
  const [selectedVariant, setSelectedVariant] = useState(0);
  const [isGenerated, setIsGenerated] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const toast = useToast(), result = useRef<HTMLElement>(null);

  function buildBrief() {
    const lines = [
      `Firma: ${company.businessName}`,
      company.industry && `Branża: ${company.industry}`,
      company.description && `Opis: ${company.description}`,
      company.offerings && `Oferta: ${company.offerings}`,
      company.prices && `Ceny podane przez firmę: ${company.prices}`,
      company.communicationStyle && `Preferowany styl komunikacji: ${company.communicationStyle}`,
      company.website && `Strona: ${company.website}`,
      `Kanał: ${platform}`,
      `Cel: ${goal}`,
      topic.trim() && `Temat: ${topic.trim()}`,
      photo && "Zdjęcie: dołączone — post ma opisywać to, co na nim widać.",
      `Ton: ${tone}`,
      `Emoji: ${includeEmoji ? "można użyć oszczędnie" : "nie używaj"}`,
      callToAction.trim() && `Wezwanie do działania: ${callToAction.trim()}`,
      "Nie wymyślaj cen, promocji, efektów ani faktów, których nie podała firma.",
    ].filter(Boolean);
    return lines.join("\n");
  }

  function prepareBrief() {
    setError("");
    setNotice("");
    if (topic.trim().length < 3 && !photo) {
      setError("Wpisz temat (co najmniej 3 znaki) albo dodaj zdjęcie.");
      return;
    }
    setOutput(buildBrief());
    setVariants([]);
    setIsGenerated(false);
  }

  async function generate() {
    setError("");
    setNotice("");
    if (topic.trim().length < 3 && !photo) {
      setError("Wpisz temat (co najmniej 3 znaki) albo dodaj zdjęcie.");
      return;
    }
    setBusy(true);
    let fingerprint = "";
    try {
      const image = photo ? await resizeForAi(photo.blob) : undefined;
      const requestBody = { topic, platform, goal, tone, callToAction, includeEmoji, ...(image ? { image } : {}) };
      const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(requestBody)));
      fingerprint = `ai-content:${Array.from(new Uint8Array(bytes), value => value.toString(16).padStart(2, "0")).join("")}`;
      // Klucz chroni przed podwójnym generowaniem tylko wtedy, gdy poprzednia próba jeszcze trwa. Po każdej odpowiedzi
      // serwera go zwalniamy, inaczej „Spróbuj ponownie” przez całą dobę odbijałoby się od nieudanej próby.
      const ask = async () => {
        const response = await fetch("/api/content/generate", {
          method: "POST",
          headers: { "Content-Type": "application/json", "Idempotency-Key": getOrCreatePendingIdempotencyKey(window.localStorage, fingerprint, { maxAgeMs: STUCK_AFTER_MS }) },
          body: JSON.stringify(requestBody),
        });
        const data = await response.json().catch(() => ({}));
        const running = response.status === 409 && ["reserved", "provider_started"].includes(data.outcome);
        if (!running) clearPendingIdempotencyKey(window.localStorage, fingerprint);
        return { response, data, finished: response.status === 409 && Boolean(data.outcome) && !running };
      };
      let { response, data, finished } = await ask();
      if (finished) ({ response, data, finished } = await ask());
      if (!response.ok) throw new Error(data.error || "Nie udało się wygenerować treści.");
      const generatedVariants = Array.isArray(data.variants) ? data.variants : [data.content];
      if (generatedVariants.length === 0 || generatedVariants.some((item: unknown) => typeof item !== "string" || !item.trim())) {
        throw new Error("Generator nie zwrócił prawidłowej treści.");
      }
      setVariants(generatedVariants);
      setSelectedVariant(0);
      setOutput(generatedVariants[0]);
      setIsGenerated(true);
      requestAnimationFrame(() => { if (window.matchMedia("(max-width: 1080px)").matches) result.current?.scrollIntoView({ behavior: "smooth", block: "start" }); });
      if (typeof data.note === "string") setNotice(data.note);
    } catch (cause) {
      setError(errorText(cause, "Wystąpił błąd. Spróbuj ponownie."));
    } finally {
      setBusy(false);
    }
  }

  async function saveDraft() {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/social/posts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          body: output,
          platform: ({ Instagram: "instagram", Facebook: "facebook" } as Record<string, string>)[platform],
          source: isGenerated ? "ai_generation" : "manual",
          mediaIds: photo ? [photo.id] : [],
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Nie udało się zapisać szkicu.");
      toast({ message: photo ? "Zapisano post ze zdjęciem. Teraz możesz go opublikować albo zaplanować." : "Zapisano post. Teraz możesz go opublikować albo zaplanować." });
      onSaved(data.ids?.[0] || "");
    } catch (cause) {
      setError(errorText(cause, "Nie udało się zapisać szkicu."));
    } finally {
      setBusy(false);
    }
  }

  async function copyOutput() {
    const content = output;
    if (!content) return;
    try {
      await navigator.clipboard.writeText(content);
      setNotice(isGenerated ? "Treść skopiowana." : "Brief skopiowany.");
    } catch {
      setError("Przeglądarka nie pozwoliła skopiować tekstu. Zaznacz go i skopiuj ręcznie.");
    }
  }

  function downloadOutput() {
    const content = output;
    if (!content) return;
    const url = URL.createObjectURL(new Blob([content], { type: "text/plain;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = isGenerated ? "post-firmowy.txt" : "brief-posta.txt";
    link.click();
    URL.revokeObjectURL(url);
    setNotice("Plik został pobrany.");
  }

  const ready = topic.trim().length >= 3 || Boolean(photo);
  return <div className="ws-split is-side is-half">
    <section className="ws-main" aria-label="O czym ma być post">
      <div className="ws-body content-form">
        <PhotoPicker organizationId={organizationId} photo={photo} onChange={setPhoto} disabled={busy} />
        <label>{photo ? "O czym ma być post (opcjonalnie)" : "O czym ma być post"}<textarea rows={3} maxLength={180} value={topic} onChange={event => setTopic(event.target.value)} placeholder={photo ? "np. nowy bukiet, 120 zł" : "np. jak przygotować ogród na wiosnę"} /></label>
        {questions.length > 0 && <div className="content-questions"><p id="content-questions">O to pytali klienci w wiadomościach</p><div className="ws-chips" role="group" aria-labelledby="content-questions">{questions.map(({ question }) => <button type="button" key={question} className={topic === question.slice(0, 180) ? "active" : ""} aria-pressed={topic === question.slice(0, 180)} onClick={() => { setTopic(question.slice(0, 180)); setGoal("Edukacja klientów"); }}>{question}</button>)}</div>
          {questions.some(({ question, answered }) => !answered && topic === question.slice(0, 180)) && <p className="is-hint" role="status">Asystent nie zna jeszcze odpowiedzi na to pytanie. <Link className="text-link" href="/style#pytania">Dodaj odpowiedź</Link>, a post powie coś konkretnego.</p>}</div>}
        <div className="content-form-grid"><label>Gdzie<select value={platform} onChange={event => setPlatform(event.target.value)}>{platforms.map(item => <option key={item}>{item}</option>)}</select></label><label>Cel<select value={goal} onChange={event => setGoal(event.target.value)}>{goals.map(item => <option key={item}>{item}</option>)}</select></label><label>Ton<select value={tone} onChange={event => setTone(event.target.value)}>{tones.map(item => <option key={item}>{item}</option>)}</select></label><label>Co ma zrobić klient<input maxLength={120} value={callToAction} onChange={event => setCallToAction(event.target.value)} placeholder="np. napisać, żeby umówić termin" /></label></div>
        <Switch label="Używaj emoji" description="Oszczędnie, najwyżej kilka w poście." checked={includeEmoji} onChange={setIncludeEmoji} />
      </div>
      {error && <p className="ws-problem" role="alert">{error}</p>}
      <div className="ws-dock is-save"><p>{!aiEnabled ? "Generowanie zadziała po połączeniu AI w Integracjach." : "Nazwę, ofertę i ceny asystent bierze z profilu firmy."}</p>
        <div className="content-actions"><button type="button" className="secondary-button" onClick={prepareBrief} title="Gotowy opis zadania, który możesz wkleić do innego AI">Przygotuj brief</button><button type="button" className="primary-button" onClick={generate} disabled={!aiEnabled || busy || !ready}>{busy ? "Piszę…" : aiEnabled ? "Napisz post" : "AI wyłączone"}</button></div></div>
    </section>
    <section ref={result} className="ws-side content-result" aria-label={isGenerated ? "Wersje posta" : "Podgląd"} aria-busy={busy}>
      {output ? <>
        <header className="content-result-head"><h2>{isGenerated ? "Wybierz wersję" : "Brief posta"}</h2><p>{isGenerated ? "Popraw ją, jak chcesz, i zapisz." : "To opis zadania, a nie gotowy post."}</p></header>
        {isGenerated && variants.length > 1 && <div className="ws-chips" role="group" aria-label="Wybierz wersję posta">{variants.map((variant, index) => <button type="button" key={index} aria-pressed={selectedVariant === index} className={selectedVariant === index ? "active" : ""} onClick={() => { setSelectedVariant(index); setOutput(variant); }}>Wersja {index + 1}</button>)}</div>}
        <textarea id="content-output" className="content-output-editor" value={output} onChange={event => { const value = event.target.value; setOutput(value); if (isGenerated) setVariants(current => current.map((variant, index) => index === selectedVariant ? value : variant)); }} aria-label={isGenerated ? `Treść posta, wersja ${selectedVariant + 1}` : "Brief posta"} />
        {notice && <p className="ui-hint" role="status">{notice}</p>}
        <div className="content-result-actions">{isGenerated && <button type="button" className="primary-button" disabled={busy || !output.trim()} onClick={saveDraft}>{busy ? "Zapisuję…" : "Zapisz i przejdź dalej"}</button>}<button type="button" className="secondary-button" onClick={copyOutput}>Kopiuj</button><button type="button" className="text-button" onClick={downloadOutput}>Pobierz plik</button></div>
      </> : busy ? <div className="ws-list-wait"><Skeleton lines={7} /></div> : <div className="ws-empty"><strong>Tu pojawią się trzy wersje</strong><p>Dodaj zdjęcie albo wpisz temat i kliknij „Napisz post”.</p></div>}
    </section>
  </div>;
}
