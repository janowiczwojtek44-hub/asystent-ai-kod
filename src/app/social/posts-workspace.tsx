"use client";

import { useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { useRouter } from "next/navigation";
import { api, errorText } from "@/app/calendar/api";
import { loadCovers, type PostMedia } from "@/app/social/media";
import { PlatformIcon, platformOf } from "@/app/social/platform";
import PostPane, { Thumb } from "@/app/social/post-pane";
import { POST_GROUPS, statusOf, type Post } from "@/app/social/posts";
import { Skeleton, useToast } from "@/app/ui";
import Drawer from "@/app/ui/drawer";
import { TileGroup } from "@/app/ui/workspace";
import { useConfirm } from "@/app/use-confirm";
import { createClient } from "@/lib/supabase/client";
import { formatWarsaw } from "@/lib/warsaw-time.mjs";

export type PostList = { posts: Post[]; rejected: Post[] };
/** Wartość zamiast identyfikatora: nowy szkic pisany samodzielnie. */
export const NEW_POST = "new";
const SEARCH_FROM = 8;

/** Posty jak na tablicy: każdy wygląda tak, jak zobaczą go klienci. Kliknięty wysuwa się z boku. */
export default function PostsWorkspace({ posts, setPosts, rejected, loaded, problem, reload, open, setOpen, startMedia, organizationId, canManage, connected, onWrite }: {
  posts: Post[]; setPosts: Dispatch<SetStateAction<Post[]>>; rejected: Post[]; loaded: boolean; problem: string; reload: () => Promise<void>;
  /** Otwarty post albo NEW_POST. */
  open: string; setOpen: (id: string) => void; /** Zdjęcia zaznaczone w galerii dla nowego szkicu. */ startMedia: PostMedia[];
  organizationId: string; canManage: boolean; connected: boolean; onWrite: () => void;
}) {
  const [ask, confirmDialog] = useConfirm(), router = useRouter(), toast = useToast(), supabase = useMemo(() => createClient(), []);
  const [query, setQuery] = useState(""), [trash, setTrash] = useState(false), [error, setError] = useState(""), [covers, setCovers] = useState<Record<string, PostMedia>>({});
  const dirty = useRef(false);
  // Skasowany albo odrzucony post nie może zostać „otwarty”.
  useEffect(() => { if (loaded && open && open !== NEW_POST && !posts.some(post => post.id === open)) setOpen(""); }, [loaded, open, posts, setOpen]);

  // Zdjęcia dochodzą po tekście. Bez nich podgląd też jest czytelny, więc błąd nie zatrzymuje listy.
  useEffect(() => {
    let live = true;
    loadCovers(supabase, organizationId, posts.map(post => post.id)).then(next => { if (live) setCovers(next); }).catch(() => undefined);
    return () => { live = false; };
  }, [supabase, organizationId, posts]);

  const text = query.trim().toLocaleLowerCase("pl"), found = text ? posts.filter(post => post.body.toLocaleLowerCase("pl").includes(text)) : posts;
  const post = posts.find(item => item.id === open) || null;

  async function show(id: string) {
    if (dirty.current && !await ask("Masz niezapisane zmiany w poście. Porzucić je?")) return;
    setOpen(id);
  }
  /** Odrzucony post od razu znika z listy i z liczników. „Cofnij” przywraca go jako szkic. */
  async function reject(post: Post) {
    await api("POST", `/api/social/posts/${post.id}`, { status: "rejected" });
    dirty.current = false; setOpen("");
    setPosts(current => current.filter(item => item.id !== post.id));
    toast({ message: "Odrzucono. Post zniknął z listy.", actionLabel: "Cofnij", onAction: () => void restore(post) });
    await reload().catch(() => undefined); router.refresh();
  }
  async function restore(post: Post) {
    setError("");
    try { await api("POST", `/api/social/posts/${post.id}`, { status: "draft" }); await reload(); router.refresh(); toast({ message: "Przywrócono post jako szkic." }); }
    catch (cause) { setError(errorText(cause, "Nie udało się przywrócić posta.")); }
  }
  const tile = (item: Post) => {
    const state = statusOf(item.status), cover = covers[item.id];
    return <button key={item.id} type="button" className={`tile post-tile${cover ? " has-photo" : ""}`} aria-haspopup="dialog" onClick={() => void show(item.id)}>
      <span className="post-tile-top"><PlatformIcon id={item.platform} size={34} /><span>
        <strong>{platformOf(item.platform).name}</strong>
        <span className={`ws-state is-${state.tone}`}>{item.status === "scheduled" && item.scheduled_at ? `Wyjdzie ${formatWarsaw(item.scheduled_at)}` : `${state.label}, ${formatWarsaw(item.created_at)}`}</span>
      </span></span>
      <span className="post-tile-text">{item.body.trim() || "Pusty post"}</span>
      {cover && <span className="post-tile-photo"><Thumb asset={cover} /></span>}
    </button>;
  };

  if (loaded && !posts.length && !rejected.length && !problem && open !== NEW_POST) return <div className="ws-card"><div className="ws-empty">
    <strong>Tu będą Twoje posty</strong>
    <p>Napisz, o czym ma być post, a asystent przygotuje trzy wersje do wyboru. Nic nie wyjdzie bez Twojej zgody.</p>
    <div className="ws-choice"><button type="button" className="primary-button" onClick={onWrite}>Napisz pierwszy post</button><button type="button" className="secondary-button" onClick={() => setOpen(NEW_POST)}>Wpiszę własny tekst</button></div>
  </div></div>;

  return <>
    {confirmDialog}
    {(problem || error) && <p className="form-message error" role="alert">{problem || error}</p>}
    {posts.length >= SEARCH_FROM && <input className="ws-search ws-find" type="search" aria-label="Szukaj w postach" placeholder="Szukaj w postach" value={query} maxLength={80} autoComplete="off" onChange={event => setQuery(event.target.value)} />}
    {!loaded && <div className="tiles is-feed" aria-busy="true">{[0, 1, 2].map(item => <div key={item} className="tile post-tile"><Skeleton lines={5} /></div>)}</div>}
    {POST_GROUPS.map(group => <TileGroup key={group.title} title={group.title} className="is-feed" items={found.filter(item => group.statuses.includes(item.status))}>{tile}</TileGroup>)}
    {loaded && !found.length && !problem && <div className="ws-card"><div className="ws-empty"><strong>{text ? "Nic nie znaleźliśmy" : "Brak postów"}</strong><p>{text ? "Spróbuj innego słowa z posta." : "Kliknij „Nowy post”, a asystent przygotuje trzy wersje do wyboru."}</p></div></div>}
    {rejected.length > 0 && !text && <section className="ws-section">
      <button type="button" className="text-button" aria-expanded={trash} onClick={() => setTrash(value => !value)}>{trash ? "Ukryj odrzucone" : `Pokaż odrzucone (${rejected.length === 20 ? "ostatnie 20" : rejected.length})`}</button>
      {trash && <div className="tiles is-feed">{rejected.map(item => <article key={item.id} className="tile post-tile is-off">
        <span className="post-tile-top"><PlatformIcon id={item.platform} size={34} /><span><strong>{platformOf(item.platform).name}</strong><span className="ws-state">Odrzucony</span></span></span>
        <span className="post-tile-text">{item.body.trim() || "Pusty post"}</span>
        {canManage && <button type="button" className="secondary-button" onClick={() => void restore(item)}>Przywróć jako szkic</button>}
      </article>)}</div>}
    </section>}

    {(post || open === NEW_POST) && <Drawer label={post ? "Post" : "Nowy post"} onClose={() => void show("")}><PostPane key={open} post={post} organizationId={organizationId} canManage={canManage} connected={connected} startMedia={open === NEW_POST ? startMedia : undefined}
      onBack={() => void show("")} onCreated={ids => { void reload().then(() => setOpen(ids[0] || "")).catch(() => setOpen("")); }} onChanged={async () => { await reload(); router.refresh(); }} onReject={reject} onDirty={value => { dirty.current = value; }} /></Drawer>}
  </>;
}
