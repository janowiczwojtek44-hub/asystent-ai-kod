"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useConfirm } from "@/app/use-confirm";
import AppIcon from "@/app/app-icon";
import { More, Steps } from "@/app/integrations/integration-card";
import { tidyAddress } from "@/lib/ui/address";
import { errorText } from "@/lib/ui/error-text.mjs";

/** Własny płatny klucz (Zaawansowane): tylko te trzy usługi. */
const PAID = [
  { id: "openai", name: "ChatGPT (OpenAI)", company: "OpenAI", keysUrl: "https://platform.openai.com/api-keys", keysLabel: "platform.openai.com → API keys", subscription: "ChatGPT Plus" },
  { id: "gemini", name: "Gemini (Google)", company: "Google", keysUrl: "https://aistudio.google.com/apikey", keysLabel: "aistudio.google.com → Get API key", subscription: "Google AI Pro" },
  { id: "anthropic", name: "Claude (Anthropic)", company: "Anthropic", keysUrl: "https://console.anthropic.com/settings/keys", keysLabel: "console.anthropic.com → API Keys", subscription: "Claude Pro" },
] as const;
const RETIRED: Record<string, string> = { mistral: "Mistral", deepseek: "DeepSeek", xai: "xAI" };

type ProviderRow = { provider: string; status: string; lastErrorCode: string | null; lastUsedAt: string | null; retired: boolean; needsReconnect: boolean };
type Overview = { providers: ProviderRow[]; active: { provider: string; kind: "free" | "paid" } | null; quota: { used: number; limit: number; exhausted: boolean } | null; encryptionReady: boolean };

/** Komunikaty po powrocie z logowania OpenRouter (?ai=…). */
const RETURN_ERRORS: Record<string, string> = {
  expired: "Logowanie trwało zbyt długo albo zostało przerwane. Kliknij „Połącz AI” jeszcze raz.",
  state: "Nie udało się potwierdzić logowania. Kliknij „Połącz AI” jeszcze raz w tej samej przeglądarce.",
  role: "AI może połączyć właściciel albo administrator firmy.",
  feature: "Twój pakiet nie obejmuje funkcji AI. Napisz do nas, a sprawdzimy.",
  setup: "Łączenie AI jest chwilowo wyłączone. Napisz do nas, a włączymy je.",
  network: "Nie udało się połączyć z OpenRouter. Sprawdź internet i kliknij „Połącz AI” jeszcze raz.",
  exchange: "OpenRouter nie potwierdził połączenia. Kliknij „Połącz AI” jeszcze raz.",
  save: "Nie udało się zapisać połączenia. Spróbuj ponownie za chwilę.",
};

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: "no-store", ...init, headers: init?.body ? { "content-type": "application/json" } : undefined });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || "Operacja nie powiodła się.");
  return payload as T;
}

export default function AiProviderSettings({ usage }: { organizationName: string; usage?: ReactNode }) {
  const [ask, confirmDialog] = useConfirm();
  const [data, setData] = useState<Overview | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [keys, setKeys] = useState<Record<string, string>>({});

  async function load() { setData(await call<Overview>("/api/ai/providers")); }
  useEffect(() => {
    void load().catch(cause => setError(errorText(cause, "Nie udało się wczytać ustawień AI.")));
    // Powrót z OpenRouter: pokaż wynik i usuń parametry z adresu.
    const params = new URLSearchParams(window.location.search);
    const result = params.get("ai");
    if (!result) return;
    if (result === "connected") setNotice("Połączono. Asystent AI jest gotowy — nic więcej nie musisz wybierać.");
    else if (result === "cancelled") setNotice("Łączenie anulowane. Możesz połączyć AI w każdej chwili.");
    else setError(RETURN_ERRORS[params.get("reason") || ""] || "Nie udało się połączyć AI. Kliknij „Połącz AI” jeszcze raz.");
    tidyAddress(url => { url.searchParams.delete("ai"); url.searchParams.delete("reason"); });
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
  const openrouter = rows.find(row => row.provider === "openrouter");
  const active = data?.active || null;
  const retired = rows.filter(row => row.retired);
  const staleKeys = rows.filter(row => row.needsReconnect && !row.retired);
  const needsReconnect = !!data && !active && (retired.length > 0 || staleKeys.length > 0);
  const freeBlocked = active?.kind === "free" && openrouter?.lastErrorCode === "free_models_blocked";
  const rejected = active?.kind === "free" && openrouter?.lastErrorCode === "provider_credentials_rejected";
  const paidName = (id: string) => PAID.find(item => item.id === id)?.name || id;

  return <section className="ai-settings int-pane int-ai" id="ai-provider-settings">
    {confirmDialog}
    <p className="int-purpose">{!data ? "Sprawdzam połączenie…"
      : active?.kind === "paid" ? `Asystent używa Twojego klucza ${paidName(active.provider)} do wszystkich zadań. Koszty nalicza dostawca.`
        : active ? "AI jest połączone przez Twoje darmowe konto OpenRouter. Asystent sam dobiera modele — nic nie musisz wybierać."
          : "Kliknij „Połącz AI”, zaloguj się na darmowe konto OpenRouter i potwierdź. Wrócisz tutaj z gotowym asystentem — bez kopiowania kluczy."}</p>

    {data && !data.encryptionReady && <div className="int-note is-error" role="alert">Łączenie AI jest chwilowo wyłączone. Napisz do nas, a włączymy je.</div>}
    {needsReconnect && <div className="int-note is-error" role="alert">
      {retired.length > 0
        ? `Twoje dotychczasowe połączenie AI (${retired.map(row => RETIRED[row.provider]).join(", ")}) nie jest już obsługiwane. Kliknij „Połącz AI”, żeby asystent znów działał.`
        : "Twoje połączenie AI trzeba odnowić. Kliknij „Połącz AI” albo zapisz klucz ponownie w Ustawieniach zaawansowanych."}
    </div>}
    {freeBlocked && <div className="int-note is-error" role="alert">
      Ustawienia prywatności Twojego konta OpenRouter blokują darmowe modele. Otwórz <a href="https://openrouter.ai/settings/privacy" target="_blank" rel="noreferrer">openrouter.ai/settings/privacy</a>, włącz opcje dla darmowych modeli (Free endpoints) i zapisz. Potem asystent zadziała sam.
    </div>}
    {rejected && <div className="int-note is-error" role="alert">OpenRouter odrzucił połączenie (np. klucz został usunięty na koncie). Kliknij „Połącz ponownie”.</div>}
    {active?.kind === "free" && data?.quota && <p className={data.quota.exhausted ? "int-note is-wait" : "ai-free-note"} role="status">
      {data.quota.exhausted
        ? "Darmowy limit AI na dziś się skończył. Asystent sam dokończy wiadomości po północy (czasu UTC) — nic nie musisz robić."
        : `Dziś użyto ${data.quota.used} z ok. ${data.quota.limit} darmowych zapytań. Asystent segreguje wiele wiadomości naraz i zostawia zapas na odpowiedzi.`}
    </p>}
    {error && <div className="form-message error" role="alert">{error}</div>}
    {notice && <div className="form-message success" role="status">{notice}</div>}

    <div className="int-actions">
      {!openrouter
        ? <a className="primary-button" href="/api/ai/openrouter/start">Połącz AI</a>
        : <>
          <a className="secondary-button" href="/api/ai/openrouter/start">Połącz ponownie</a>
          <button type="button" className="text-button danger-text" disabled={busy !== ""} onClick={() => void remove("openrouter", "Darmowe AI", "Rozłączyć AI?\n\nAsystent przestanie pisać odpowiedzi i posty (chyba że masz własny płatny klucz). Klucz usuniemy z naszej bazy. Możesz go też unieważnić na swoim koncie OpenRouter w Settings → API Keys.")}>{busy === "remove-openrouter" ? "Rozłączam…" : "Rozłącz"}</button>
        </>}
    </div>

    <div className="int-more-row">
      <More label="Jak to działa?" open={!!data && !openrouter && !active}>
        <Steps items={[
          "Kliknij „Połącz AI”.",
          "Zaloguj się na OpenRouter albo załóż darmowe konto (np. przez Google). Karta nie jest potrzebna.",
          "Kliknij „Authorize”, żeby pozwolić asystentowi korzystać z AI na Twoim koncie.",
          "Wrócisz tutaj z komunikatem „Połączono”. Gotowe.",
        ]} />
      </More>
      <More label="Co to jest i ile kosztuje?">
        <p>Asystent pisze za Ciebie odpowiedzi na wiadomości, posty i oferty. Korzysta z darmowych modeli AI przez Twoje konto OpenRouter, więc nic nie płacisz.</p>
        <p>Darmowe konto ma limit ok. 50 zapytań dziennie. Asystent go oszczędza: segreguje wiele wiadomości w jednym zapytaniu, nie analizuje dwa razy tej samej wiadomości, powiadomienia automatów pomija, a zapas zostawia na odpowiedzi. Gdy limit się skończy, dokończy następnego dnia.</p>
      </More>
    </div>

    <details className="int-advanced">
      <summary><span>Ustawienia zaawansowane</span><small>Własny płatny klucz, prywatność i zużycie</small><AppIcon name="arrow-down-01" size={16} /></summary>
      <div className="int-advanced-body">
        <h3 className="int-advanced-title">Własny płatny klucz API</h3>
        <p className="ai-free-note">Nie musisz tego robić — darmowe AI wystarcza. Jeśli wolisz płatne AI, wklej klucz z <strong>płatnego konta API</strong>. Abonament czatu (ChatGPT Plus, Google AI Pro, Claude Pro) to co innego i tu nie zadziała. Zapisany klucz obsługuje wszystkie zadania, także pisanie.</p>
        <div className="ai-providers">
          {PAID.map(item => {
            const row = rows.find(entry => entry.provider === item.id);
            const inUse = active?.kind === "paid" && active.provider === item.id;
            return <article key={item.id} className="ai-provider-row">
              <div>
                <strong>{item.name}</strong>
                <small>Wymaga płatnego konta API (opłata za użycie). Abonament {item.subscription} to co innego. Klucz: <a href={item.keysUrl} target="_blank" rel="noreferrer">{item.keysLabel}</a>.</small>
                {row && <small>{row.needsReconnect ? "Klucz zapisany przed zmianą — wklej go ponownie." : inUse ? row.status === "error" ? "Ostatnio klucz nie zadziałał — sprawdź środki na koncie API." : "Klucz zapisany i używany." : "Klucz zapisany."}</small>}
              </div>
              <div className="ai-key-row">
                <label>Klucz API<input type="password" value={keys[item.id] || ""} onChange={event => setKeys(current => ({ ...current, [item.id]: event.target.value }))} autoComplete="new-password" spellCheck={false} maxLength={512} placeholder={row ? "Wklej nowy klucz, aby zmienić" : "Wklej klucz API"} /></label>
                <button type="button" className="secondary-button" disabled={busy !== "" || (keys[item.id] || "").trim().length < 10} onClick={() => void savePaidKey(item)}>{busy === `key-${item.id}` ? "Sprawdzam…" : "Zapisz klucz"}</button>
                {row && <button type="button" className="text-button danger-text" disabled={busy !== ""} onClick={() => void remove(item.id, item.name, `Usunąć klucz ${item.name}?\n\nAsystent wróci do darmowego AI (jeśli jest połączone).`)}>Usuń klucz</button>}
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
            <li><strong>Gdzie działa AI.</strong> Zapytania przetwarza wybrany dostawca AI (OpenRouter i jego partnerzy albo OpenAI, Google, Anthropic), zwykle poza UE, głównie w USA. Darmowe modele mogą zapisywać treść zapytań, dlatego nie wpisuj do bazy wiedzy danych wrażliwych.</li>
          </ul>
        </div>
        {usage}
      </div>
    </details>
  </section>;
}
