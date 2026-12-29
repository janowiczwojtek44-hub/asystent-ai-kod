"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useToast } from "@/app/ui";
import { asQuestion, askedText, DAILY_COOKIE, promiseText, savedText, type DailyQuestion } from "@/lib/knowledge/daily.mjs";
import { errorText } from "@/lib/ui/error-text.mjs";

/** Jedno pytanie dziennie. Właściciel odpowiada raz, a asystent zapamiętuje i sam odpisuje wszystkim, którzy o to pytali. */
export default function QuestionCard({ question, mark }: { question: DailyQuestion; mark: string }) {
  const router = useRouter(), toast = useToast();
  const [answer, setAnswer] = useState(""), [busy, setBusy] = useState(""), [error, setError] = useState(""), [gone, setGone] = useState(false);
  if (gone) return null;

  const call = async (url: string, method: string, body: unknown) => {
    const response = await fetch(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || "Nie udało się zapisać. Spróbuj ponownie za chwilę.");
    return result as { drafts?: number };
  };
  /** Do jutra o nic więcej nie pytamy. */
  const close = () => { document.cookie = `${DAILY_COOKIE}=${mark}; path=/; max-age=${2 * 86400}; samesite=lax`; setGone(true); router.refresh(); };
  const act = async (name: string, run: () => Promise<void>) => {
    setBusy(name); setError("");
    try { await run(); close(); } catch (cause) { setError(errorText(cause, "Nie udało się zapisać. Spróbuj ponownie za chwilę.")); setBusy(""); }
  };
  const save = (event: React.FormEvent) => {
    event.preventDefault();
    void act("save", async () => {
      const { drafts = 0 } = await call("/api/knowledge", "POST", { title: question.question.slice(0, 160), content: answer, appliesTo: ["general"], appliesWhen: `gdy klient pyta: ${question.question}`.slice(0, 500), gapIds: question.ids });
      toast({ message: savedText(drafts), tone: "ok" });
    });
  };
  const skip = () => void act("skip", async () => {
    await call("/api/knowledge/gaps", "PATCH", { ids: question.ids, status: "dismissed" });
    toast({ message: "Dobrze, o to już nie zapytamy.", tone: "ok", actionLabel: "Cofnij", onAction: () => { void call("/api/knowledge/gaps", "PATCH", { ids: question.ids, status: "open" }).catch(() => undefined); } });
  });

  return <section className="day-question" aria-labelledby="question-title">
    <p>{askedText(question.count)}</p>
    <h2 id="question-title">{asQuestion(question.question)}</h2>
    <form onSubmit={save}>
      <label htmlFor="question-answer">{question.count > 1 ? "Co im odpisać?" : "Co odpisać?"}</label>
      <textarea id="question-answer" required minLength={2} maxLength={4000} rows={2} value={answer} onChange={event => setAnswer(event.target.value)} placeholder="Napisz tak, jak powiesz klientowi. Jedno zdanie wystarczy." />
      {error && <p className="form-message error" role="alert">{error}</p>}
      <div className="day-question-actions">
        <button type="submit" className="primary-button" disabled={Boolean(busy) || answer.trim().length < 2}>{busy === "save" ? "Zapisuję…" : "Zapisz odpowiedź"}</button>
        <button type="button" className="text-button" disabled={Boolean(busy)} onClick={close}>Nie dziś</button>
        <button type="button" className="text-button" disabled={Boolean(busy)} onClick={skip}>Nie pytaj o to</button>
      </div>
      <p className="day-question-note">{promiseText(question.waiting)}</p>
    </form>
  </section>;
}
