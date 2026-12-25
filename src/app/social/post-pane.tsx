"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import Link from "next/link";
import AppIcon from "@/app/app-icon";
import { api, errorText } from "@/app/calendar/api";
import { ACCEPTED_MEDIA, isImage, loadAssets, uploadAssets, type Asset, type PostMedia } from "@/app/social/media";
import { PLATFORMS, PlatformGlyph, PlatformIcon, platformOf, type Platform } from "@/app/social/platform";
import { statusOf, type Post, type Version } from "@/app/social/posts";
import { Button, Skeleton, useToast } from "@/app/ui";
import { Sheet } from "@/app/ui/sheet";
import { MoreMenu, PaneHead } from "@/app/ui/workspace";
import { useConfirm } from "@/app/use-confirm";
import { createClient } from "@/lib/supabase/client";
import { formatWarsaw, nextHourWarsawInput, warsawInputToIso } from "@/lib/warsaw-time.mjs";

const MAX_MEDIA = 10;
const SOURCES: Record<string, string> = { ai_revision: "Poprawka AI", ai_generation: "Wersja AI", scheduled_ai: "Propozycja AI" };
const keyOf = (media: PostMedia[]) => media.map(asset => asset.id).sort().join(",");

/** Zdjęcia do posta wybierane z galerii firmy. Nowe pliki też trafiają do galerii. */
function MediaPicker({ organizationId, chosen, onClose, onDone }: { organizationId: string; chosen: PostMedia[]; onClose: () => void; onDone: (media: PostMedia[]) => void }) {
  const supabase = useMemo(() => createClient(), []);
  const [assets, setAssets] = useState<Asset[] | null>(null), [picked, setPicked] = useState(chosen), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  useEffect(() => { loadAssets(supabase, organizationId).then(setAssets).catch(cause => { setAssets([]); setError(errorText(cause)); }); }, [supabase, organizationId]);
  const toggle = (asset: PostMedia) => setPicked(list => list.some(item => item.id === asset.id) ? list.filter(item => item.id !== asset.id) : list.length >= MAX_MEDIA ? list : [...list, asset]);
  async function add(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files || []);
    event.target.value = "";
    if (!files.length) return;
    setBusy(true); setError("");
    try {
      const added = await uploadAssets(supabase, organizationId, files), list = await loadAssets(supabase, organizationId);
      setAssets(list); setPicked(current => [...current, ...list.filter(asset => added.includes(asset.id))].slice(0, MAX_MEDIA));
    } catch (cause) { setError(errorText(cause, "Nie udało się dodać plików.")); }
    finally { setBusy(false); }
  }
  return <Sheet open onClose={onClose} title="Zdjęcia do posta" description="Instagram przyjmuje jedno zdjęcie JPEG. Na Facebooku zdjęcie jest dodatkiem."
    footer={<><label className={`secondary-button media-upload${busy ? " disabled" : ""}`}>{busy ? "Dodaję…" : "Dodaj z urządzenia"}<input type="file" accept={ACCEPTED_MEDIA} multiple disabled={busy} onChange={add} /></label><Button variant="primary" onClick={() => onDone(picked)}>{picked.length ? `Gotowe (${picked.length})` : "Gotowe"}</Button></>}>
    {error && <p className="ws-problem" role="alert">{error}</p>}
    {!assets ? <Skeleton lines={5} /> : assets.length ? <div className="media-tiles is-picker">{assets.map(asset => {
      const on = picked.some(item => item.id === asset.id);
      return <button key={asset.id} type="button" className={`media-tile${on ? " is-on" : ""}`} aria-pressed={on} aria-label={asset.description || asset.asset_name} onClick={() => toggle(asset)}><Thumb asset={asset} />{on && <span className="media-tile-mark"><AppIcon name="tick-circle" size={20} /></span>}</button>;
    })}</div> : <div className="ws-empty"><strong>Galeria jest pusta</strong><p>Dodaj zdjęcie z telefonu albo komputera. Zostanie też w galerii.</p></div>}
  </Sheet>;
}

export function Thumb({ asset }: { asset: PostMedia }) {
  if (!asset.preview) return <span className="media-tile-none"><AppIcon name={isImage(asset) ? "gallery" : "video-play"} size={20} /></span>;
  return isImage(asset)
    // eslint-disable-next-line @next/next/no-img-element -- miniatura z podpisanego linku
    ? <img src={asset.preview} alt="" loading="lazy" />
    : <video src={asset.preview} preload="metadata" muted playsInline />;
}

/** Post w wysuwanym panelu: treść, zdjęcia, poprawki AI i wcześniejsze wersje. Na dole zawsze jeden następny krok. */
export default function PostPane({ post, organizationId, canManage, connected, startMedia = [], onBack, onCreated, onChanged, onReject, onDirty }: {
  /** Puste: nowy szkic pisany samodzielnie. */
  post: Post | null; organizationId: string; canManage: boolean; /** Czy Facebook jest połączony. Bez tego nie da się publikować. */ connected: boolean;
  startMedia?: PostMedia[]; onBack: () => void; onCreated: (ids: string[]) => void; onChanged: () => Promise<void>; onReject: (post: Post) => Promise<void>; onDirty: (dirty: boolean) => void;
}) {
  const [ask, confirmDialog] = useConfirm(), toast = useToast(), supabase = useMemo(() => createClient(), []);
  const [body, setBody] = useState(post?.body || ""), [platforms, setPlatforms] = useState<Platform[]>([(post?.platform as Platform) || "facebook"]);
  const [media, setMedia] = useState<PostMedia[]>(startMedia), [saved, setSaved] = useState({ body: post?.body || "", platform: post?.platform || "", media: "" });
  const [versions, setVersions] = useState<Version[]>([]), [ready, setReady] = useState(!post);
  const [instruction, setInstruction] = useState(""), [revised, setRevised] = useState(false);
  const [busy, setBusy] = useState(""), [error, setError] = useState("");
  const [picking, setPicking] = useState(false), [planning, setPlanning] = useState(false), [at, setAt] = useState(nextHourWarsawInput());
  const id = post?.id || "", status = post?.status || "", platform = platforms[0];
  const dirty = post ? ready && (body !== saved.body || platform !== saved.platform || keyOf(media) !== saved.media) : Boolean(body.trim());
  const report = useRef(onDirty); report.current = onDirty;
  useEffect(() => { report.current(dirty); return () => report.current(false); }, [dirty]);

  const loadDetails = useCallback(async () => {
    if (!id) return;
    const result = await api<{ versions?: Version[]; media?: PostMedia[] }>("GET", `/api/social/posts/${id}`), list = result.media || [];
    setVersions(result.versions || []); setMedia(list); setSaved(current => ({ ...current, media: keyOf(list) })); setReady(true);
    if (list.length) setMedia(await loadAssets(supabase, organizationId, list.map(asset => asset.id)).catch(() => list));
  }, [id, organizationId, supabase]);
  useEffect(() => { loadDetails().catch(() => setError("Nie udało się wczytać zdjęć i wersji posta. Otwórz go jeszcze raz.")); }, [loadDetails]);

  async function run(label: string, action: () => Promise<void>, fallback: string) {
    if (busy) return;
    setBusy(label); setError("");
    try { await action(); } catch (cause) { setError(errorText(cause, fallback)); } finally { setBusy(""); }
  }
  const save = () => run("save", async () => {
    const source = revised ? "ai_revision" : "manual", mediaIds = media.map(asset => asset.id);
    if (!post) {
      const result = await api<{ ids?: string[]; mediaSaved?: boolean }>("POST", "/api/social/posts", { body, platforms, source, mediaIds });
      toast(result.mediaSaved === false ? { message: "Zapisano post, ale nie udało się dołączyć wszystkich zdjęć.", tone: "error" } : { message: (result.ids?.length || 1) > 1 ? "Zapisano dwa szkice, po jednym na każdą stronę." : "Zapisano szkic." });
      onDirty(false); onCreated(result.ids || []);
      return;
    }
    const result = await api<{ mediaSaved?: boolean }>("PATCH", `/api/social/posts/${id}`, { body, platform, source, instruction: revised ? instruction : undefined, mediaIds });
    setSaved({ body, platform, media: result.mediaSaved === false ? saved.media : keyOf(media) }); setRevised(false); setInstruction("");
    await onChanged();
    if (result.mediaSaved === false) throw new Error("Tekst jest zapisany, ale nie udało się dołączyć zdjęć. Zapisz jeszcze raz.");
    await loadDetails(); toast({ message: "Zapisano zmiany." });
  }, "Nie udało się zapisać posta.");
  const improve = () => run("ai", async () => {
    const result = await api<{ body: string }>("POST", "/api/social/posts/revise", { body, instruction, platform });
    setBody(result.body); setRevised(true); toast({ message: "Asystent poprawił tekst. Sprawdź go i zapisz." });
  }, "Nie udało się poprawić posta przez AI.");
  const setStatus = (next: "approved" | "draft") => run(next, async () => {
    await api("POST", `/api/social/posts/${id}`, { status: next });
    await onChanged(); toast({ message: next === "approved" ? "Post zatwierdzony. Możesz go opublikować albo zaplanować." : "Post wrócił do szkiców." });
  }, "Nie udało się zmienić stanu posta.");
  const publish = async () => {
    if (!await ask(`Opublikować ten post teraz ${platformOf(platform).on}? Zobaczą go od razu wszyscy obserwujący.`)) return;
    await run("publish", async () => {
      const response = await fetch(`/api/social/posts/${id}/publish`, { method: "POST" }), result = await response.json().catch(() => ({}));
      if (!response.ok) { await onChanged().catch(() => undefined); throw new Error(result.outcome === "unknown" ? `${result.error} Nie ponawiaj publikacji, najpierw sprawdź swoją stronę.` : result.error || "Nie udało się opublikować posta."); }
      await onChanged(); toast({ message: "Post opublikowany.", tone: "ok" });
    }, "Nie udało się opublikować posta.");
  };
  const schedule = () => run("schedule", async () => {
    const iso = warsawInputToIso(at);
    if (!iso) throw new Error("Wybierz dzień i godzinę.");
    const result = await api<{ scheduledAt: string }>("POST", `/api/social/posts/${id}/schedule`, { scheduledAt: iso, idempotencyKey: crypto.randomUUID() });
    setPlanning(false); await onChanged(); toast({ message: `Post wyjdzie ${formatWarsaw(result.scheduledAt)}.`, tone: "ok" });
  }, "Nie udało się zaplanować posta.");
  const unschedule = async () => {
    if (!await ask("Odwołać termin? Post wróci do zatwierdzonych i sam się nie opublikuje.")) return;
    await run("cancel", async () => { await api("POST", `/api/social/posts/${id}/schedule/cancel`); await onChanged(); toast({ message: "Odwołano termin. Post czeka w zatwierdzonych." }); }, "Nie udało się odwołać terminu.");
  };
  const undo = () => { setBody(saved.body); setPlatforms([saved.platform as Platform]); setRevised(false); setError(""); void loadDetails().catch(() => undefined); };
  const pickPlatform = (next: Platform) => setPlatforms(current => post ? [next] : current.includes(next) ? current.length > 1 ? current.filter(item => item !== next) : current : [...current, next]);

  const jpeg = media.length === 1 && media[0].mime_type === "image/jpeg";
  const mediaProblem = platforms.includes("instagram") && !jpeg ? "Instagram potrzebuje dokładnie jednego zdjęcia JPEG." : media.length && !jpeg ? "Facebook przyjmie stąd jedno zdjęcie JPEG." : "";
  const publishable = ["draft", "approved"].includes(status), closed = ["published", "publishing"].includes(status), state = statusOf(status);
  const title = post ? `Post ${platformOf(post.platform).on}` : "Nowy post";

  const dock = () => {
    const busyNow = Boolean(busy);
    if (!post) return { text: "Szkic widzisz tylko Ty. Opublikujesz go albo zaplanujesz po zapisaniu.", buttons: <Button variant="primary" loading={busy === "save"} disabled={!body.trim()} onClick={() => void save()}>Zapisz szkic</Button> };
    if (dirty) return { text: "Masz niezapisane zmiany.", buttons: <><Button disabled={busyNow} onClick={undo}>Cofnij</Button><Button variant="primary" loading={busy === "save"} disabled={!body.trim()} onClick={() => void save()}>Zapisz zmiany</Button></> };
    if (!canManage) return closed ? null : { text: "Zatwierdza i publikuje właściciel albo administrator.", buttons: null };
    if (status === "pending_approval") return { text: "Propozycja czeka na Twoją decyzję. Nic nie wyjdzie bez Ciebie.", buttons: <><Button loading={busy === "reject"} disabled={busyNow} onClick={() => void run("reject", () => onReject(post), "Nie udało się odrzucić posta.")}>Odrzuć</Button><Button variant="primary" loading={busy === "approved"} onClick={() => void setStatus("approved")}>Zatwierdź</Button></> };
    if (status === "scheduled") return { text: post.scheduled_at ? `Wyjdzie sam ${formatWarsaw(post.scheduled_at)}.` : "Czeka na swój termin.", buttons: <Button loading={busy === "cancel"} onClick={() => void unschedule()}>Odwołaj termin</Button> };
    if (status === "failed") return { text: "Sprawdź na swojej stronie, czy post się nie pojawił. Jeśli nie, zatwierdź go ponownie.", buttons: <Button variant="primary" loading={busy === "approved"} onClick={() => void setStatus("approved")}>Zatwierdź ponownie</Button> };
    if (!publishable) return null;
    if (!connected) return { text: <>Żeby opublikować post, <Link className="text-link" href="/integrations#facebook">połącz Facebooka</Link>. Możesz go też skopiować i wkleić samodzielnie.</>, buttons: status === "draft" ? <Button loading={busy === "approved"} onClick={() => void setStatus("approved")}>Zatwierdź</Button> : null };
    if (planning) return { text: <label className="post-when"><span>Kiedy opublikować</span><input type="datetime-local" value={at} onChange={event => setAt(event.target.value)} /></label>, buttons: <><Button disabled={busyNow} onClick={() => setPlanning(false)}>Anuluj</Button><Button variant="primary" loading={busy === "schedule"} disabled={!at || Boolean(mediaProblem)} onClick={() => void schedule()}>Zaplanuj</Button></> };
    return {
      text: mediaProblem || (status === "approved" ? "Post jest gotowy." : "Opublikuj od razu albo zatwierdź, żeby ustawić termin."),
      buttons: <>{status === "approved" ? <Button disabled={busyNow || Boolean(mediaProblem)} onClick={() => setPlanning(true)}>Zaplanuj</Button> : <Button loading={busy === "approved"} disabled={busyNow} onClick={() => void setStatus("approved")}>Zatwierdź</Button>}
        <Button variant="primary" loading={busy === "publish"} disabled={Boolean(mediaProblem)} onClick={() => void publish()}>Opublikuj teraz</Button></>,
    };
  };
  const foot = dock();

  return <article className="ws-pane" aria-label={title}>
    {confirmDialog}
    <PaneHead onBack={onBack} icon={<PlatformIcon id={platform} size={42} />} title={title} sub={post ? post.scheduled_at && status === "scheduled" ? `Zaplanowany: ${formatWarsaw(post.scheduled_at)}` : `Utworzony ${formatWarsaw(post.created_at)}` : "Piszesz samodzielnie"} actions={post && <>
      <span className={`ws-state is-${state.tone}`}>{state.label}</span>
      <MoreMenu label="Więcej opcji posta">
        <button type="button" onClick={() => { void navigator.clipboard?.writeText(body).then(() => toast({ message: "Skopiowano treść posta." }), () => toast({ message: "Przeglądarka nie pozwoliła skopiować. Zaznacz tekst ręcznie.", tone: "error" })); }}><AppIcon name="copy" size={17} />Kopiuj treść</button>
        {canManage && ["pending_approval", "approved", "failed"].includes(status) && <button type="button" disabled={Boolean(busy)} onClick={() => void setStatus("draft")}><AppIcon name="edit-2" size={17} />Przenieś do szkiców</button>}
        {canManage && ["draft", "pending_approval", "approved"].includes(status) && <button type="button" className="danger-text" disabled={Boolean(busy)} onClick={() => void run("reject", () => onReject(post), "Nie udało się odrzucić posta.")}><AppIcon name="trash" size={17} />Odrzuć post</button>}
      </MoreMenu>
    </>} />
    <div className="ws-body">
      <section className="ws-block">
        <header><h3>Treść</h3>{!closed && <div className="ws-chips" role="group" aria-label={post ? "Gdzie opublikować" : "Gdzie opublikować, można wybrać obie strony"}>{PLATFORMS.map(item => <button key={item.id} type="button" aria-pressed={platforms.includes(item.id)} className={platforms.includes(item.id) ? "active" : ""} onClick={() => pickPlatform(item.id)}><PlatformGlyph id={item.id} size={15} />{item.name}</button>)}</div>}</header>
        <textarea className="post-text" rows={9} maxLength={10000} value={body} readOnly={closed} aria-label="Treść posta" placeholder="Napisz, co nowego w firmie…" onChange={event => { setBody(event.target.value); setRevised(false); }} />
        {!post && platforms.length > 1 && <p className="ui-hint">Powstaną dwa osobne posty z tą samą treścią.</p>}
      </section>
      <section className="ws-block">
        <header><h3>Zdjęcia</h3>{!closed && media.length > 0 && <button type="button" className="text-button" onClick={() => setPicking(true)}>Zmień</button>}</header>
        {media.length > 0 ? <div className="media-tiles is-small">{media.map(asset => <span key={asset.id} className="media-tile" title={asset.asset_name}><Thumb asset={asset} />{!closed && <button type="button" className="media-tile-remove" aria-label={`Usuń z posta: ${asset.asset_name || "zdjęcie"}`} onClick={() => setMedia(list => list.filter(item => item.id !== asset.id))}><AppIcon name="close-circle" size={20} /></button>}</span>)}</div>
          : closed ? <p className="ws-text">Bez zdjęcia.</p> : <button type="button" className="secondary-button post-add-media" onClick={() => setPicking(true)}><AppIcon name="gallery" size={18} />Dodaj zdjęcie</button>}
      </section>
      {!closed && body.trim() && <section className="ws-block">
        <header><h3>Poprawki przez AI</h3><p>Napisz, co zmienić. Na darmowym modelu nic nie płacisz.</p></header>
        <div className="post-ai"><input maxLength={1000} value={instruction} aria-label="Co poprawić w poście" placeholder="np. krócej i z zachętą do telefonu" onChange={event => setInstruction(event.target.value)} onKeyDown={event => { if (event.key === "Enter" && instruction.trim() && !busy) { event.preventDefault(); void improve(); } }} /><Button loading={busy === "ai"} disabled={!instruction.trim()} onClick={() => void improve()}>Popraw</Button></div>
      </section>}
      {versions.length > 1 && <section className="ws-block">
        <header><h3>Wcześniejsze wersje</h3><p>Kliknij, żeby wrócić do którejś z nich.</p></header>
        <div className="ws-rows">{versions.slice(1).map(version => <button key={version.id} type="button" className="ws-row is-plain" disabled={closed} onClick={() => { setBody(version.body); setPlatforms([version.platform as Platform]); setRevised(false); }}>
          <span className="ws-row-main"><span className="ws-row-top"><strong>{SOURCES[version.source] || "Zmiana ręczna"}</strong><time dateTime={version.created_at}>{formatWarsaw(version.created_at)}</time></span><span className="ws-row-text">{version.instruction || version.body}</span></span>
        </button>)}</div>
      </section>}
    </div>
    {error && <p className="ws-problem" role="alert">{error}</p>}
    {foot && <div className="ws-dock is-save">{typeof foot.text === "string" ? <p>{foot.text}</p> : <div className="post-dock-text">{foot.text}</div>}{foot.buttons && <div>{foot.buttons}</div>}</div>}
    {picking && <MediaPicker organizationId={organizationId} chosen={media} onClose={() => setPicking(false)} onDone={list => { setMedia(list); setPicking(false); }} />}
  </article>;
}
