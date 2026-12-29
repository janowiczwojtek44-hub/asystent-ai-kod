"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useConfirm } from "@/app/use-confirm";
import AppIcon from "@/app/app-icon";
import { More } from "@/app/integrations/integration-card";
import { aiIncluded, aiWrites, allowanceMeter, allowanceNotice, type AllowanceView } from "@/lib/ai/allowance-view.mjs";
import { errorText } from "@/lib/ui/error-text.mjs";

/** Własny płatny klucz (Zaawansowane): tylko te trzy usługi. */
const PAID = [
  { id: "openai", name: "ChatGPT (OpenAI)", company: "OpenAI", keysUrl: "https://platform.openai.com/api-keys", keysLabel: "platform.openai.com → API keys", subscription: "ChatGPT Plus" },
  { id: "gemini", name: "Gemini (Google)", company: "Google", keysUrl: "https://aistudio.google.com/apikey", keysLabel: "aistudio.google.com → Get API key", subscription: "Google AI Pro" },
  { id: "anthropic", name: "Claude (Anthropic)", company: "Anthropic", keysUrl: "https://console.anthropic.com/settings/keys", keysLabel: "console.anthropic.com → API Keys", subscription: "Claude Pro" },
] as const;
const RETIRED: Record<string, string> = { mistral: "Mistral", deepseek: "DeepSeek", xai: "xAI" };

type ProviderRow = { provider: string; status: string; lastErrorCode: string | null; lastUsedAt: string | null; retired: boolean; needsReconnect: boolean };
type Overview = { providers: ProviderRow[]; active: string | null; encryptionReady: boolean };

/** Co asystent może teraz robić, jednym zdaniem. */
function purpose(allowance: AllowanceView | null, ownKey: string) {
  if (ownKey) return `Asystent pisze na Twoim kluczu ${ownKey}. Koszty nalicza dostawca, a nasz limit odpowiedzi Cię nie dotyczy.`;
  if (allowance?.source === "none") return allowance.ended ? `Asystent nie pisze, bo skończył się Twój ${allowance.ended === "trial" ? "okres próbny" : "plan"}.` : "Asystent zacznie pisać, gdy włączysz okres próbny albo plan.";
  if (allowance && !aiIncluded(allowance)) return "Twój plan nie obejmuje pisania przez AI. Wiadomości i kalendarz działają normalnie.";
  return "Asystent czyta wiadomości i pisze za Ciebie odpowiedzi, posty i oferty. Nic nie łączysz i nic nie dopłacasz: AI jest w cenie.";
}

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: "no-store", ...init, headers: init?.body ? { "content-type": "application/json" } : undefined });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || "Operacja nie powiodła się.");
  return payload as T;
}

export default function AiProviderSettings({ allowance }: { allowance: AllowanceView | null }) {
  const [ask, confirmDialog] = useConfirm();
  const [data, setData] = useState<Overview | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [keys, setKeys] = useState<Record<string, string>>({});

  async function load() { setData(await call<Overview>("/api/ai/providers")); }
  useEffect(() => {
    void load().catch(cause => setError(errorText(cause, "Nie udało się wczytać ustawień AI.")));
  }, []);

  async function act(id: string, action: () => Promise<void>) {
    setBusy(id); setError(""); setNotice("");
    try { await action(); } catch (cause) { setError(errorText(cause, "Operacja nie powiodła się.")); }
    finally { setBusy(""); }
  }

  const remove = (providerId: string, label: string, question: string) => act(`remove-${providerId}`, async () => {
    if (!await ask(question)) return;
    await call(`/api/ai/providers?provider=${encodeURIComponent(providerId)}`, { method: "DELETE" });
    await load(); setNotice(`${label}: rozłączono.`);
  });

  const savePaidKey = (item: (typeof PAID)[number]) => act(`key-${item.id}`, async () => {
    const apiKey = (keys[item.id] || "").trim();
    if (!await ask(`Zapisać klucz ${item.name}?\n\nAsystent będzie go używał do wszystkich zadań, także do pisania odpowiedzi i postów. Koszty nalicza ${item.company} na Twoim koncie API według swojego cennika — my nic nie doliczamy.\n\nAbonament czatu (${item.subscription}) to co innego: nie obejmuje API.`)) return;
    await call("/api/ai/providers", { method: "PUT", body: JSON.stringify({ provider: item.id, apiKey, costConsent: true }) });
    setKeys(current => ({ ...current, [item.id]: "" }));
    await load(); setNotice(`Klucz ${item.name} działa. Asystent używa go teraz do wszystkich zadań.`);
  });

  const rows = data?.providers || [];
  const active = PAID.find(item => item.id === data?.active);
  const retired = rows.filter(row => row.retired);
  const meter = active ? null : allowanceMeter(allowance), stopped = active ? null : allowanceNotice(allowance);

  return <section className="ai-settings int-pane int-ai" id="ai-provider-settings">
    {confirmDialog}
    <p className="int-purpose">{purpose(allowance, active?.name || "")}</p>

    {meter && <div className="ai-meter">
      <p>{meter.text}</p>
      <span role="progressbar" aria-label="Wykorzystany limit odpowiedzi AI" aria-valuemin={0} aria-valuemax={100} aria-valuenow={meter.percent}><i style={{ width: `${meter.percent}%` }} /></span>
      {meter.renews && <small>{meter.renews}</small>}
    </div>}
    {meter?.warning && <p className="int-note is-wait" role="status">{meter.warning}</p>}
    {error && <div className="form-message error" role="alert">{error}</div>}
    {notice && <div className="form-message success" role="status">{notice}</div>}

    {!active && allowance && !aiWrites(allowance) && <div className="int-actions">{stopped?.href === "/integrations" ? <p className="int-note is-wait" role="status">{stopped.text}</p> : <Link className="primary-button" href="/plans">{stopped?.cta || "Zobacz plany"}</Link>}</div>}

    <div className="int-more-row">
      <More label="Co liczymy do limitu?">
        <p>Teksty, które napisze AI: odpowiedzi, posty, oferty i poprawki. Dłuższy tekst albo zdjęcie zużywa więcej niż krótka odpowiedź, dlatego licznik jest przybliżony. Przeczytanie i posegregowanie wiadomości to ułamek jednej odpowiedzi.</p>
        <p>Wiadomości, które piszesz bez AI, nie liczą się wcale.</p>
      </More>
      <More label="Co się stanie, gdy limit się skończy?">
        <p>Nic nie zniknie. Wiadomości dalej przychodzą i możesz na nie odpisywać, tylko asystent przestaje pisać. Możesz wziąć wyższy plan albo poczekać do pierwszego dnia miesiąca.</p>
        <p>Gdy zostaje mniej niż jedna piąta limitu, wstrzymujemy automatyczne pomysły na posty. Reszta jest wtedy dla klientów, którzy do Ciebie piszą.</p>
      </More>
    </div>

    <details className="int-advanced">
      <summary><span>Ustawienia zaawansowane</span><small>Prywatność i własny płatny klucz</small><AppIcon name="arrow-down-01" size={16} /></summary>
      <div className="int-advanced-body">
        <h3 className="int-advanced-title">Własny płatny klucz API</h3>
        <p className="ai-free-note">Nie musisz tego robić: AI jest w cenie planu. Jeśli wolisz rozliczać się z dostawcą, wklej klucz z <strong>płatnego konta API</strong>. Wtedy nasz limit odpowiedzi Cię nie dotyczy. Abonament czatu (ChatGPT Plus, Google AI Pro, Claude Pro) to co innego i tu nie zadziała. Zapisany klucz obsługuje wszystkie zadania, także pisanie.</p>
        <div className="ai-providers">
          {PAID.map(item => {
            const row = rows.find(entry => entry.provider === item.id);
            const inUse = active?.id === item.id;
            return <article key={item.id} className="ai-provider-row">
              <div>
                <strong>{item.name}</strong>
                <small>Wymaga płatnego konta API (opłata za użycie). Abonament {item.subscription} to co innego. Klucz: <a href={item.keysUrl} target="_blank" rel="noreferrer">{item.keysLabel}</a>.</small>
                {row && <small>{row.needsReconnect ? "Klucz zapisany przed zmianą — wklej go ponownie." : inUse ? row.status === "error" ? "Ostatnio klucz nie zadziałał — sprawdź środki na koncie API." : "Klucz zapisany i używany." : "Klucz zapisany."}</small>}
              </div>
              <div className="ai-key-row">
                <label>Klucz API<input type="password" value={keys[item.id] || ""} onChange={event => setKeys(current => ({ ...current, [item.id]: event.target.value }))} autoComplete="new-password" spellCheck={false} maxLength={512} placeholder={row ? "Wklej nowy klucz, aby zmienić" : "Wklej klucz API"} /></label>
                <button type="button" className="secondary-button" disabled={busy !== "" || (keys[item.id] || "").trim().length < 10} onClick={() => void savePaidKey(item)}>{busy === `key-${item.id}` ? "Sprawdzam…" : "Zapisz klucz"}</button>
                {row && <button type="button" className="text-button danger-text" disabled={busy !== ""} onClick={() => void remove(item.id, item.name, `Usunąć klucz ${item.name}?\n\nAsystent wróci do AI z Twojego planu.`)}>Usuń klucz</button>}
              </div>
            </article>;
          })}
        </div>
        {retired.length > 0 && <p className="ai-free-note">Zapisany klucz {retired.map(row => RETIRED[row.provider]).join(", ")} nie jest już używany. <button type="button" className="text-button" disabled={busy !== ""} onClick={() => void Promise.all(retired.map(row => call(`/api/ai/providers?provider=${row.provider}`, { method: "DELETE" }))).then(load).catch(() => undefined)}>Usuń go</button></p>}

        <div className="ai-privacy">
          <h3>Prywatność danych klientów</h3>
          <ul>
            <li><strong>Anonimizacja — zawsze włączona.</strong> Zanim wiadomość klienta trafi do AI, asystent zastępuje imię i nazwisko nadawcy, e-maile, telefony, PESEL, numery kont i kart, adresy oraz kody pocztowe znacznikami (np. [TELEFON_1]). Prawdziwe dane wracają do szkicu dopiero na naszym serwerze.</li>
            <li><strong>Baza danych w UE.</strong> Wiadomości, baza wiedzy i zaszyfrowane klucze przechowujemy we Frankfurcie.</li>
            <li><strong>Treść nie zostaje u dostawcy AI.</strong> Wysyłamy ją tylko do serwerów, które jej nie zapisują i nie uczą na niej modeli. Zwykle stoją poza UE, głównie w USA. Przy własnym kluczu obowiązują zasady Twojego konta u dostawcy.</li>
          </ul>
        </div>
      </div>
    </details>
  </section>;
}
