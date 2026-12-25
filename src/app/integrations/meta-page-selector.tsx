"use client";

import { useState } from "react";
import { errorText } from "@/lib/ui/error-text.mjs";

type MetaPage = {
  id: string;
  name: string;
  tasks: string[];
  instagramAccountId: string | null;
  instagramUsername: string;
  canPublish: boolean;
};

export default function MetaPageSelector({ pages, selectedPageId, canReconnect = false }: {
  pages: MetaPage[];
  selectedPageId: string | null;
  canReconnect?: boolean;
}) {
  const [selected, setSelected] = useState(selectedPageId || "");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  async function choose(pageId: string) {
    setSelected(pageId);
    setNotice("");
    if (!pageId) return;
    setBusy(true);
    try {
      const response = await fetch("/api/integrations/meta/pages", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ pageId }),
        cache: "no-store",
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Nie udało się zapisać wyboru.");
      setNotice("Wybrana strona została zapisana.");
    } catch (error) {
      setSelected(selectedPageId || "");
      setNotice(errorText(error, "Nie udało się zapisać wyboru."));
    } finally {
      setBusy(false);
    }
  }

  const eligiblePages = pages.filter(page => page.canPublish);
  return <div className="integration-page-selection">
    <label htmlFor="meta-page-select">Strona Facebook do publikacji</label>
    <select id="meta-page-select" value={selected} onChange={event => void choose(event.target.value)} disabled={busy || eligiblePages.length === 0}>
      <option value="">Wybierz stronę</option>
      {eligiblePages.map(page => <option key={page.id} value={page.id}>
        {page.name}{page.instagramUsername ? `, Instagram @${page.instagramUsername}` : ""}
      </option>)}
    </select>
    {pages.length === 0 && <small role="alert">Facebook nie udostępnił żadnej strony. W oknie Facebooka kliknij Edytuj ustawienia, wybierz portfolio firmowe i zaznacz stronę oraz konto Instagram.</small>}
    {pages.length > 0 && eligiblePages.length === 0 && <small role="alert">
      Masz dostęp do: {pages.map(page => `„${page.name}”`).join(", ")}, ale bez uprawnień do publikowania. Potrzebna jest pełna kontrola nad stroną albo zadanie „Tworzenie treści”. Poproś administratora strony lub portfolio firmowego o taki dostęp i połącz ponownie.
    </small>}
    {notice && <small role="status">{notice}</small>}
    <small>Na tę stronę asystent publikuje zatwierdzone i zaplanowane posty. Wiadomości z Messengera i komentarze trafiają do Skrzynki.</small>
    <div className="integration-page-missing">
      <small>
        Nie widzisz swojej strony? Facebook pokazuje tylko strony zaznaczone przy łączeniu. Połącz ponownie, w oknie Facebooka kliknij „Edytuj ustawienia”, wybierz portfolio firmowe i zaznacz wszystkie strony, których chcesz używać.
      </small>
      {canReconnect && <a className="secondary-button" href="/api/integrations/meta/start">Wybierz strony na Facebooku</a>}
    </div>
  </div>;
}
