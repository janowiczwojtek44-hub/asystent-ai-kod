"use client";

import { useCallback, useEffect, useMemo, useState, type ChangeEvent } from "react";
import AppIcon from "@/app/app-icon";
import { ACCEPTED_MEDIA, isImage, loadAssets, removeAssets, uploadAssets, type Asset, type PostMedia } from "@/app/social/media";
import { Thumb } from "@/app/social/post-pane";
import { Field, Skeleton, useToast } from "@/app/ui";
import Drawer from "@/app/ui/drawer";
import { PaneHead, RowIcon } from "@/app/ui/workspace";
import { useConfirm } from "@/app/use-confirm";
import { pluralPl } from "@/lib/plural-pl.mjs";
import { createClient } from "@/lib/supabase/client";
import { errorText } from "@/lib/ui/error-text.mjs";

const files = (count: number) => `${count} ${pluralPl(count, ["plik", "pliki", "plików"])}`;
const listOf = (value: string, max: number) => value.split(",").map(item => item.trim()).filter(Boolean).slice(0, max);

/** Zdjęcia i filmy firmy razem z opisami, z których asystent bierze pomysły na posty. Kliknięte wysuwa się z boku. */
export default function MediaGallery({ organizationId, onUse }: { organizationId: string; /** Nowy szkic z zaznaczonymi zdjęciami. */ onUse: (media: PostMedia[]) => void }) {
  const [ask, confirmDialog] = useConfirm(), toast = useToast(), supabase = useMemo(() => createClient(), []);
  const [assets, setAssets] = useState<Asset[] | null>(null), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const [query, setQuery] = useState(""), [type, setType] = useState("all"), [category, setCategory] = useState("all");
  const [checked, setChecked] = useState<string[]>([]), [open, setOpen] = useState("");

  const load = useCallback(async () => setAssets(await loadAssets(supabase, organizationId)), [organizationId, supabase]);
  useEffect(() => { load().catch(cause => { setAssets([]); setError(errorText(cause, "Nie udało się wczytać galerii.")); }); }, [load]);

  async function upload(event: ChangeEvent<HTMLInputElement>) {
    const chosen = Array.from(event.target.files || []);
    event.target.value = "";
    if (!chosen.length) return;
    setBusy(true); setError("");
    try { const added = await uploadAssets(supabase, organizationId, chosen); await load(); setOpen(added[0] || ""); toast({ message: `Dodano ${files(added.length)}. Napisz krótko, co na nich widać.` }); }
    catch (cause) { setError(errorText(cause, "Nie udało się przesłać plików.")); await load().catch(() => undefined); }
    finally { setBusy(false); }
  }
  async function update(asset: Asset, patch: Partial<Pick<Asset, "asset_name" | "description" | "categories" | "tags">>) {
    setAssets(list => list && list.map(item => item.id === asset.id ? { ...item, ...patch } : item));
    const { error: failed } = await supabase.from("social_media_assets").update(patch).eq("organization_id", organizationId).eq("id", asset.id);
    if (failed) { toast({ message: "Nie udało się zapisać opisu. Spróbuj ponownie.", tone: "error" }); await load().catch(() => undefined); } else toast({ message: "Zapisano opis." });
  }
  async function remove(list: Asset[]) {
    if (!list.length || !await ask(`Usunąć ${files(list.length)} z galerii? Tego nie da się cofnąć.`)) return;
    setBusy(true); setError("");
    try {
      const removed = await removeAssets(supabase, organizationId, list);
      setChecked(current => current.filter(id => !removed.includes(id))); if (removed.includes(open)) setOpen("");
      await load();
      if (removed.length === list.length) toast({ message: `Usunięto ${files(removed.length)}.` }); else setError(`Usunięto ${removed.length} z ${list.length}. Spróbuj usunąć pozostałe jeszcze raz.`);
    } catch (cause) { setError(errorText(cause, "Nie udało się usunąć pliku.")); }
    finally { setBusy(false); }
  }

  const all = assets || [], categories = Array.from(new Set(all.flatMap(asset => asset.categories))).sort((a, b) => a.localeCompare(b, "pl"));
  const text = query.trim().toLocaleLowerCase("pl");
  const visible = all.filter(asset => (!text || `${asset.asset_name} ${asset.description} ${asset.tags.join(" ")} ${asset.categories.join(" ")}`.toLocaleLowerCase("pl").includes(text))
    && (category === "all" || asset.categories.includes(category)) && (type === "all" || asset.mime_type.startsWith(type)));
  const marked = all.filter(asset => checked.includes(asset.id)), allMarked = visible.length > 0 && visible.every(asset => checked.includes(asset.id)), current = all.find(asset => asset.id === open), next = all.find(asset => !asset.description && asset.id !== open);
  const adder = <label className={`secondary-button media-upload${busy ? " disabled" : ""}`}><AppIcon name="add" size={17} />{busy ? "Dodaję…" : "Dodaj pliki"}<input type="file" accept={ACCEPTED_MEDIA} multiple disabled={busy} onChange={upload} /></label>;

  return <>
    {confirmDialog}
    <section className="ws-card" aria-label="Zdjęcia i filmy">
      <div className="media-head">
        {marked.length ? <>
          <strong className="media-marked">Zaznaczono: {marked.length}</strong>
          <button type="button" className="text-button" onClick={() => setChecked(allMarked ? checked.filter(id => !visible.some(asset => asset.id === id)) : Array.from(new Set([...checked, ...visible.map(asset => asset.id)])))}>{allMarked ? "Odznacz" : "Zaznacz wszystkie"}</button>
          <button type="button" className="text-button danger-text" disabled={busy} onClick={() => void remove(marked)}>Usuń</button>
          <button type="button" className="secondary-button" disabled={marked.length > 10} title={marked.length > 10 ? "Do posta można wybrać najwyżej 10 plików" : undefined} onClick={() => onUse(marked)}>Użyj w poście</button>
        </> : <>
          <input className="ws-search" type="search" aria-label="Szukaj w galerii" placeholder="Nazwa, opis albo tag" value={query} onChange={event => setQuery(event.target.value)} />
          {all.some(asset => !isImage(asset)) && <select aria-label="Rodzaj plików" value={type} onChange={event => setType(event.target.value)}><option value="all">Zdjęcia i filmy</option><option value="image/">Zdjęcia</option><option value="video/">Filmy</option></select>}
          {categories.length > 0 && <select aria-label="Kategoria" value={category} onChange={event => setCategory(event.target.value)}><option value="all">Każda kategoria</option>{categories.map(item => <option key={item} value={item}>{item}</option>)}</select>}
          {adder}
        </>}
      </div>
      <div aria-busy={!assets}>
        {error && <p className="ws-problem" role="alert">{error}</p>}
        {!assets ? <div className="ws-list-wait"><Skeleton lines={6} /></div> : visible.length ? <div className="media-tiles">{visible.map(asset => <div key={asset.id} className={`media-tile${checked.includes(asset.id) ? " is-on" : ""}`}>
          <button type="button" className="media-tile-open" aria-label={`Otwórz: ${asset.description || asset.asset_name || "plik"}`} aria-haspopup="dialog" onClick={() => setOpen(asset.id)}><Thumb asset={asset} /></button>
          <span className={`media-tile-note${asset.description ? "" : " is-empty"}`}>{asset.description || "Dodaj opis"}</span>
          <label className="media-tile-check"><input type="checkbox" checked={checked.includes(asset.id)} aria-label={`Zaznacz: ${asset.asset_name || "plik"}`} onChange={() => setChecked(list => list.includes(asset.id) ? list.filter(id => id !== asset.id) : [...list, asset.id])} /></label>
        </div>)}</div>
          : <div className="ws-empty"><strong>{all.length ? "Nic nie znaleźliśmy" : "Galeria jest pusta"}</strong><p>{all.length ? "Zmień szukane słowo albo filtr." : "Dodaj zdjęcia swoich prac, produktów, zespołu i miejsca, najlepiej JPEG. Przy każdym napisz krótko, co na nim jest."}</p></div>}
      </div>
      <p className="ws-card-foot">Asystent nie ogląda zdjęć, tylko czyta opisy. Z nich bierze pomysły na posty i od razu dołącza zdjęcie. Galerię widzi tylko Twój zespół.</p>
    </section>
    {current && <Drawer label={current.asset_name || "Plik"} onClose={() => setOpen("")}><article key={current.id} className="ws-pane" aria-label={current.asset_name || "Plik"}>
        <PaneHead onBack={() => setOpen("")} icon={<RowIcon icon={isImage(current) ? "gallery" : "video-play"} size={42} />} title={current.asset_name || "Bez nazwy"} sub={`${isImage(current) ? "Zdjęcie" : "Film"}, ${(current.byte_size / 1024 / 1024).toFixed(1).replace(".", ",")} MB`}
          actions={<button type="button" className="ws-icon-button" aria-label="Usuń z galerii" title="Usuń z galerii" disabled={busy} onClick={() => void remove([current])}><AppIcon name="trash" size={18} /></button>} />
        <div className="ws-body">
          <div className="media-view">{current.preview && !isImage(current) ? <video src={current.preview} controls preload="metadata" /> : <Thumb asset={current} />}</div>
          <Field label="Co jest na zdjęciu" htmlFor="media-description" hint="Asystent nie ogląda zdjęcia, tylko czyta ten opis. Im konkretniej, tym lepszy post."><textarea id="media-description" rows={3} maxLength={1000} placeholder="Np. strzyżenie męskie z cieniowaniem, efekt po 40 minutach" defaultValue={current.description} onBlur={event => { if (event.target.value !== current.description) void update(current, { description: event.target.value }); }} /></Field>
          <Field label="Nazwa" htmlFor="media-name"><input id="media-name" maxLength={255} defaultValue={current.asset_name} onBlur={event => { if (event.target.value !== current.asset_name) void update(current, { asset_name: event.target.value }); }} /></Field>
          <div className="two-col">
            <Field label="Kategorie" htmlFor="media-categories" hint="Po przecinku."><input id="media-categories" defaultValue={current.categories.join(", ")} onBlur={event => { const values = listOf(event.target.value, 20); if (values.join() !== current.categories.join()) void update(current, { categories: values }); }} /></Field>
            <Field label="Tagi" htmlFor="media-tags" hint="Np. święta, lato."><input id="media-tags" defaultValue={current.tags.join(", ")} onBlur={event => { const values = listOf(event.target.value, 30); if (values.join() !== current.tags.join()) void update(current, { tags: values }); }} /></Field>
          </div>
        </div>
        <div className="ws-dock is-save"><p>Opis zapisuje się sam.</p><div>{next && <button type="button" className="secondary-button" onClick={() => setOpen(next.id)}>Następne bez opisu</button>}<button type="button" className="primary-button" onClick={() => onUse([current])}>Użyj w poście</button></div></div>
      </article></Drawer>}
  </>;
}
