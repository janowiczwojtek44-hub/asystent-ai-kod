"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import AppIcon from "@/app/app-icon";
import { api, errorText } from "@/app/calendar/api";
import ContentComposer from "@/app/content/composer";
import InboxWorkspace, { type ChannelInfo } from "@/app/inbox/inbox-workspace";
import type { PostMedia } from "@/app/social/media";
import MediaGallery from "@/app/social/media-gallery";
import type { Post } from "@/app/social/posts";
import PostsWorkspace, { NEW_POST, type PostList } from "@/app/social/posts-workspace";
import PublicationSettings from "@/app/social/publication-settings";
import SuggestionSettings from "@/app/social/suggestion-settings";
import Tabs from "@/app/ui/tabs";
import { groupConversations } from "@/lib/inbox/conversation.mjs";
import { isOpenCase } from "@/lib/today/plan.mjs";

type TabKey = "posts" | "comments" | "gallery" | "settings";
type View = TabKey | "generator";
const VIEWS: View[] = ["posts", "comments", "gallery", "settings", "generator"];

/** Social media: posty jak na tablicy, komentarze jak w Skrzynce, galeria i ustawienia. „Nowy post” otwiera pisanie z AI. */
export default function SocialWorkspace({ organizationId, role, commentChannels, company, questions }: { organizationId: string; role: string; commentChannels: ChannelInfo[]; company: Parameters<typeof ContentComposer>[0]["company"]; questions: Parameters<typeof ContentComposer>[0]["questions"] }) {
  // Zakładka jest w adresie, więc działa odświeżenie strony i linki z ekranu Start.
  const wanted = useSearchParams().get("tab") as View, view: View = VIEWS.includes(wanted) ? wanted : "posts";
  const [posts, setPosts] = useState<Post[]>([]), [rejected, setRejected] = useState<Post[]>([]), [loaded, setLoaded] = useState(false), [problem, setProblem] = useState("");
  const [open, setOpen] = useState(""), [startMedia, setStartMedia] = useState<PostMedia[]>([]), [comments, setComments] = useState(0);
  const canManage = role === "owner" || role === "admin", connected = commentChannels.some(channel => channel.connected);

  const reload = useCallback(async () => {
    try { const result = await api<PostList>("GET", "/api/social/posts"); setPosts(result.posts || []); setRejected(result.rejected || []); setProblem(""); }
    catch (cause) { setProblem(errorText(cause, "Nie można wczytać postów.")); throw cause; }
    finally { setLoaded(true); }
  }, []);
  useEffect(() => { reload().catch(() => undefined); }, [reload]);
  useEffect(() => {
    if (!connected) return;
    api<{ cases?: Parameters<typeof groupConversations>[0] }>("GET", "/api/inbox/cases?channels=facebook_comments,instagram_comments")
      .then(result => setComments(groupConversations((result.cases || []).filter(isOpenCase)).length)).catch(() => undefined);
  }, [connected]);

  const go = (next: View) => window.history.replaceState(null, "", next === "posts" ? "/social" : `/social?tab=${next}`);
  const write = () => go("generator");
  /** Szkic pisany samodzielnie, także ze zdjęciami zaznaczonymi w galerii. */
  const draft = (media: PostMedia[] = []) => { setStartMedia(media); setOpen(NEW_POST); go("posts"); };
  const pending = posts.filter(post => ["pending_approval", "failed"].includes(post.status)).length;

  return <div className="ws">
    <div className="ws-bar">
      <Tabs<View> label="Sekcje Social media" value={view} onChange={go} tabs={[
        { key: "posts", label: "Posty", count: pending, tone: "call" }, { key: "comments", label: "Komentarze", count: comments, tone: "call" }, { key: "gallery", label: "Galeria" }, { key: "settings", label: "Ustawienia" },
      ]} />
      <div className="ws-tools">
        <button type="button" className="ws-tool" aria-label="Wpisz własny tekst posta" onClick={() => draft()}><AppIcon name="edit-2" size={18} /><span>Własny tekst</span></button>
        <button type="button" className="primary-button" aria-pressed={view === "generator"} onClick={write}><AppIcon name="magicpen" size={18} />Nowy post</button>
      </div>
    </div>
    {!connected && ["posts", "generator"].includes(view) && <div className="ws-note"><p>Facebook i Instagram nie są jeszcze połączone. Posty przygotujesz już teraz, a publikować będzie można po połączeniu.</p><Link className="secondary-button" href="/integrations#facebook">Połącz Facebooka</Link></div>}
    {view === "posts" && <PostsWorkspace posts={posts} setPosts={setPosts} rejected={rejected} loaded={loaded} problem={problem} reload={reload} open={open} setOpen={setOpen} startMedia={startMedia}
      organizationId={organizationId} canManage={canManage} connected={connected} onWrite={write} />}
    {view === "generator" && <ContentComposer company={company} questions={questions} aiEnabled organizationId={organizationId} onSaved={id => { void reload().catch(() => undefined).then(() => { setOpen(id); go("posts"); }); }} />}
    {view === "gallery" && <MediaGallery organizationId={organizationId} onUse={draft} />}
    {view === "comments" && <InboxWorkspace variant="comments" channels={commentChannels} canManage={canManage} />}
    {view === "settings" && <div className="ws-card"><div className="ws-columns">
      <div className="ws-column"><SuggestionSettings canManage={canManage} /></div>
      <div className="ws-column"><PublicationSettings /></div>
    </div></div>}
  </div>;
}
