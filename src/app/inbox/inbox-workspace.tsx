"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import AppIcon from "@/app/app-icon";
import { rememberDraft } from "@/app/calendar/draft";
import { useToast } from "@/app/ui";
import Tabs from "@/app/ui/tabs";
import { onPhone } from "@/app/ui/workspace";
import { useConfirm } from "@/app/use-confirm";
import { senderContact } from "@/lib/booking/inquiry.mjs";
import { formatPhone } from "@/lib/booking/phone.mjs";
import { CHANNEL_LABELS, CHANNEL_SHORT, MODE_OPTIONS, isCommentChannel, type InboxChannel, type InboxMode } from "@/lib/inbox/channels";
import { answeredWith, baseSubject, conversationStatus, groupConversations } from "@/lib/inbox/conversation.mjs";
import { pluralPl } from "@/lib/plural-pl.mjs";
import { errorText } from "@/lib/ui/error-text.mjs";
import { warsawInputToIso } from "@/lib/warsaw-time.mjs";
import { Composer, type ComposeTo } from "./composer";
import { ConversationList } from "./conversation-list";
import { ConversationView } from "./conversation-view";
import { ScheduledList } from "./scheduled";
import { AddChannels, InboxSettings } from "./settings";
import { NEEDS_OWNER, SENDABLE_NEW, call, nextHourLocal, plannedWhen, readOf, senderLabel, type Category, type ChannelInfo, type InboxCase, type MessengerContact, type Scheduled, type Talk } from "./shared";
import { useSeen } from "./use-seen";

export type { ChannelInfo } from "./shared";

type View = "open" | "scheduled" | "done" | "noise" | "settings";
type Filter = "all" | "ready" | "owner";
type MailChannel = "gmail" | "other_email" | "imap_email";
type CasesPayload = { cases: InboxCase[]; at: string; more: boolean };
type Changes = Partial<Pick<InboxCase, "status" | "category_keys" | "ai_paused">>;

/** Nowe wiadomości pojawiają się same. Pytamy tylko o to, co się zmieniło, i tylko gdy ekran jest widoczny. */
const REFRESH_MS = 45_000, RETURN_MS = 12_000;
const DONE_STEP = 80, PATCH_LIMIT = 100;
const MAIL = new Set<InboxChannel>(["gmail", "other_email", "imap_email"]);
/** Dokłada nowsze wersje wiadomości. Niezmienione zostają tymi samymi obiektami, więc lista nie rysuje się od nowa. */
function merge(list: InboxCase[], rows: InboxCase[]) {
  const known = new Map(list.map(item => [item.id, item])), fresh = rows.filter(row => known.get(row.id)?.updated_at !== row.updated_at);
  if (!fresh.length) return list;
  for (const row of fresh) known.set(row.id, { ...known.get(row.id), ...row });
  return [...known.values()];
}

export default function InboxWorkspace({ variant, channels, canManage, initialCaseId, reviewUrl = null, businessName = "", bookLabel = "" }: {
  variant: "messages" | "comments"; channels: ChannelInfo[]; canManage: boolean; initialCaseId?: string;
  /** Link do opinii Google z Profilu firmy, do prośby o opinię jednym kliknięciem. */
  reviewUrl?: string | null; businessName?: string;
  /** „Zapisz wizytę” (lub lekcję, rezerwację). Puste, gdy firma nie ustawiła jeszcze kalendarza. */
  bookLabel?: string;
}) {
  const router = useRouter(), toast = useToast(), [ask, confirmDialog] = useConfirm();
  const messages = variant === "messages", channelList = channels.map(channel => channel.id).join(",");
  const connected = channels.filter(channel => channel.connected);
  // Wygasłe konto to nadal skrzynka z rozmowami, a nie „połącz pierwszą skrzynkę”.
  const expired = channels.filter(channel => channel.expired), working = connected.length > 0 || expired.length > 0;
  const older = channels.find(channel => channel.older);
  const nameOf = (id: InboxChannel) => channels.find(channel => channel.id === id)?.name || CHANNEL_SHORT[id];

  const [cases, setCases] = useState<InboxCase[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [modes, setModes] = useState<Record<string, InboxMode>>({});
  const [scheduled, setScheduled] = useState<Scheduled[]>([]);
  const [names, setNames] = useState<ReadonlyMap<string, string>>(new Map());
  const [view, setView] = useState<View>("open");
  const [filter, setFilter] = useState<Filter>("all");
  const [channelFilter, setChannelFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [syncing, setSyncing] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState("");
  /** Identyfikator dowolnej wiadomości z otwartej rozmowy. Link z ekranu Start (/inbox?case=…) otwiera ją od razu. */
  const [selected, setSelected] = useState(initialCaseId || "");
  const [opened, setOpened] = useState(Boolean(initialCaseId));
  const [doneCount, setDoneCount] = useState(DONE_STEP);
  const [moreDone, setMoreDone] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [knowledge, setKnowledge] = useState<Record<string, { title: string; content: string }>>({});
  /** Co się nie udało w danej rozmowie. Zostaje przy polu odpowiedzi, dopóki ktoś nie spróbuje jeszcze raz. */
  const [problems, setProblems] = useState<Record<string, string>>({});
  /** Rozmowy, w których brakująca informacja jest już zapisana, a AI jeszcze jej nie użyło. Formularz nie wraca, żeby nie zapisać jej drugi raz. */
  const [taught, setTaught] = useState<ReadonlySet<string>>(new Set());
  const [planning, setPlanning] = useState("");
  const [planAt, setPlanAt] = useState(nextHourLocal());
  const [composing, setComposing] = useState<ComposeTo | true | null>(null);
  const seen = useSeen(variant);

  const linkRef = useRef(initialCaseId || ""), atRef = useRef(""), lastRef = useRef(0), changesRef = useRef(0), doneRef = useRef(DONE_STEP), threadsRef = useRef(new Set<string>());
  const say = useCallback((message: string) => toast({ message }), [toast]);
  const sayError = useCallback((message: string) => { if (message) toast({ message, tone: "error" }); }, [toast]);

  const loadScheduled = useCallback(async () => {
    if (!messages || !canManage) return;
    const payload = await call<{ messages: Scheduled[] }>("/api/inbox/scheduled");
    setScheduled(payload.messages || []);
  }, [messages, canManage]);

  const loadCases = useCallback(async () => {
    const include = linkRef.current ? `&include=${encodeURIComponent(linkRef.current)}` : "", changes = changesRef.current;
    const payload = await call<CasesPayload>(`/api/inbox/cases?channels=${channelList}&done=${doneRef.current}${include}`);
    const list = payload.cases || [];
    if (changes !== changesRef.current) setCases(current => merge(current, list));
    // Załatwione wiadomości dociągnięte do otwartej rozmowy zostają, reszta jest dokładnie taka jak na serwerze.
    else setCases(current => { const ids = new Set(list.map(item => item.id)); return merge(current.filter(item => ids.has(item.id) || item.status === "resolved"), list); });
    atRef.current = payload.at; lastRef.current = Date.now(); setMoreDone(payload.more);
    if (linkRef.current) {
      const id = linkRef.current, talk = groupConversations(list).find(entry => entry.messages.some(item => item.id === id));
      linkRef.current = "";
      if (talk) setView(talk.state);
      else { setSelected(""); setOpened(false); say("Tej rozmowy nie ma już w skrzynce. Mogła zostać usunięta."); }
    }
  }, [channelList, say]);

  const loadSettings = useCallback(async () => {
    const payload = await call<{ settings: Array<{ channel: string; mode: InboxMode }>; categories: Category[] }>("/api/inbox/settings");
    setCategories(payload.categories || []);
    setModes(Object.fromEntries((payload.settings || []).map(item => [item.channel, item.mode])));
  }, []);

  const load = useCallback(async () => {
    try { await Promise.all([loadCases(), loadSettings()]); setFailed(""); }
    catch (cause) { setFailed(errorText(cause, "Nie udało się wczytać skrzynki.")); }
    finally { setLoaded(true); }
  }, [loadCases, loadSettings]);

  /** Lekkie odświeżenie: tylko wiadomości zmienione od ostatniego razu. */
  const refresh = useCallback(async () => {
    if (!atRef.current) return load();
    const changes = changesRef.current;
    lastRef.current = Date.now();
    const payload = await call<CasesPayload>(`/api/inbox/cases?channels=${channelList}&since=${encodeURIComponent(atRef.current)}`);
    // W trakcie pytania ktoś coś kliknął: ta odpowiedź mogłaby cofnąć jego zmianę. Następna już ją uwzględni.
    if (changes !== changesRef.current) return;
    if (payload.more) return loadCases();
    atRef.current = payload.at;
    setCases(current => merge(current, payload.cases || []));
  }, [channelList, load, loadCases]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => { void loadScheduled().catch(() => undefined); }, [loadScheduled]);
  const planned = scheduled.some(entry => entry.status === "scheduled" || entry.status === "sending");
  useEffect(() => {
    const tick = (age: number) => {
      if (document.visibilityState !== "visible" || Date.now() - lastRef.current < age) return;
      void refresh().catch(() => undefined);
      if (planned) void loadScheduled().catch(() => undefined);
    };
    const timer = window.setInterval(() => tick(REFRESH_MS - 1000), REFRESH_MS), back = () => tick(RETURN_MS);
    window.addEventListener("focus", back); document.addEventListener("visibilitychange", back);
    return () => { window.clearInterval(timer); window.removeEventListener("focus", back); document.removeEventListener("visibilitychange", back); };
  }, [refresh, loadScheduled, planned]);

  // Facebook w wiadomości podaje sam numer osoby. Imiona pobieramy raz, a gdy się nie uda, zostaje „Klient (Messenger)”.
  const nameless = canManage && cases.some(item => item.channel === "messenger" && /^\d{6,}$/.test((item.sender || "").trim()));
  useEffect(() => {
    if (!nameless) return;
    void call<{ contacts: MessengerContact[] }>("/api/inbox/exclusions/messenger").then(payload => setNames(new Map((payload.contacts || []).filter(entry => entry.name).map(entry => [entry.id, entry.name])))).catch(() => undefined);
  }, [nameless]);

  const byKey = useMemo(() => new Map(categories.map(category => [category.category_key, category])), [categories]);
  const talks = useMemo(() => groupConversations(cases), [cases]);
  const waiting = useMemo(() => new Map(scheduled.filter(entry => entry.case_id && (entry.status === "scheduled" || entry.status === "sending")).map(entry => [entry.case_id as string, entry])), [scheduled]);
  const statuses = useMemo(() => {
    const ids = new Set(waiting.keys());
    return new Map(talks.map(talk => [talk.key, conversationStatus(talk, { planned: ids, reading: (modes[talk.target.channel] || "off") !== "off" })]));
  }, [talks, waiting, modes]);
  const statusOf = (talk: Talk) => statuses.get(talk.key) || "waiting";
  const planOf = (talk: Talk) => talk.open.map(item => waiting.get(item.id)).find(Boolean) || null;

  const inFolder = (folder: View) => talks.filter(talk => talk.state === folder);
  const open = inFolder("open"), noise = inFolder("noise");
  const ready = open.filter(talk => statusOf(talk) === "ready"), owner = open.filter(talk => NEEDS_OWNER.has(statusOf(talk)));
  const activeFilter: Filter = filter === "ready" && ready.length ? "ready" : filter === "owner" && owner.length ? "owner" : "all";
  const needle = query.trim().toLowerCase();
  const matches = (talk: Talk) => needle.split(/\s+/).every(word => talk.messages.some(item => `${senderLabel(item, names)} ${item.sender} ${item.subject} ${item.summary} ${readOf(item).text} ${item.category_keys.map(key => byKey.get(key)?.name || "").join(" ")}`.toLowerCase().includes(word)));
  // Szukamy wszędzie, także w załatwionych: kto szuka, zwykle nie pamięta, gdzie to jest.
  const visible = (needle ? talks.filter(matches) : view !== "open" ? inFolder(view) : activeFilter === "ready" ? ready : activeFilter === "owner" ? owner : open)
    .filter(talk => channelFilter === "all" || talk.latest.channel === channelFilter || (channelFilter === "imap_email" && talk.latest.channel === older?.id));
  const current = (selected && talks.find(talk => talk.messages.some(item => item.id === selected))) || (linkRef.current ? null : visible[0]) || null;

  // Otwarta rozmowa: przeczytana i uzupełniona o wcześniejsze wiadomości tej osoby.
  const currentId = current?.latest.id || "", currentState = current?.state, markSeen = seen.mark;
  useEffect(() => { if (currentId && (opened || !onPhone())) markSeen(currentId); }, [currentId, opened, markSeen]);
  useEffect(() => {
    if (!currentId || currentState === "noise" || variant === "comments" || threadsRef.current.has(currentId) || (!opened && onPhone())) return;
    threadsRef.current.add(currentId);
    void call<CasesPayload>(`/api/inbox/cases?thread=${currentId}`).then(payload => setCases(list => merge(list, payload.cases || []))).catch(() => threadsRef.current.delete(currentId));
  }, [currentId, currentState, opened, variant]);

  const busyWith = (id: string) => busy.has(id);
  async function run(id: string, action: () => Promise<void>) {
    const inTalk = talks.some(talk => talk.key === id);
    setBusy(list => new Set(list).add(id));
    setProblems(list => { if (!(id in list)) return list; const next = { ...list }; delete next[id]; return next; });
    try { await action(); } catch (cause) {
      const problem = errorText(cause, "Nie udało się. Spróbuj ponownie.");
      if (!inTalk) return sayError(problem);
      setProblems(list => ({ ...list, [id]: problem }));
      // Serwer mógł zapisać, że wysyłka się nie udała. Lista ma mówić to samo.
      void refresh().catch(() => undefined);
    }
    finally { setBusy(list => { const next = new Set(list); next.delete(id); return next; }); }
  }
  function change(ids: Iterable<string>, update: (item: InboxCase) => Partial<InboxCase>) {
    const wanted = new Set(ids);
    changesRef.current++;
    setCases(list => list.map(item => wanted.has(item.id) ? { ...item, ...update(item) } : item));
  }
  const clearDraft = (talk: Talk) => setDrafts(list => { const next = { ...list }; delete next[talk.key]; return next; });
  const draftOf = (talk: Talk) => drafts[talk.key] ?? talk.draft?.reply_draft ?? "";

  function openTalk(talk: Talk) {
    setSelected(talk.latest.id); setOpened(true); setPlanning("");
    if (onPhone()) window.scrollTo({ top: 0 });
  }
  function switchView(next: View) { setView(next); setOpened(false); setSelected(""); setQuery(""); setFilter("all"); }
  /** Po załatwieniu rozmowy: na komputerze od razu następna, na telefonie powrót do listy. */
  function moveOn(talk: Talk) {
    const index = visible.findIndex(entry => entry.key === talk.key), next = visible[index + 1] || visible[index - 1];
    setSelected(!onPhone() && index >= 0 && next ? next.latest.id : ""); setOpened(false); setPlanning("");
  }

  async function save(ids: string[], changes: Changes) {
    for (let from = 0; from < ids.length; from += PATCH_LIMIT) await call("/api/inbox/cases", { method: "PATCH", body: JSON.stringify({ ids: ids.slice(from, from + PATCH_LIMIT), ...changes }) });
    change(ids, () => changes);
  }
  /** Zmiana, którą można cofnąć: wiadomości wracają do tego, co miały przed nią. */
  function saveWithUndo(items: InboxCase[], changes: { status: string } | { category_keys: string[] }, message: string) {
    const field = "status" in changes ? "status" as const : "category_keys" as const, before = new Map<string, { value: Changes; ids: string[] }>();
    for (const item of items) {
      const key = JSON.stringify(item[field]), group = before.get(key);
      if (group) group.ids.push(item.id); else before.set(key, { value: { [field]: item[field] }, ids: [item.id] });
    }
    return save(items.map(item => item.id), changes).then(() => toast({
      message, actionLabel: "Cofnij",
      onAction: () => void run("undo", async () => { for (const { value, ids } of before.values()) await save(ids, value); }),
    }));
  }

  const setDone = (talk: Talk) => run(talk.key, async () => { await saveWithUndo(talk.open, { status: "resolved" }, "Załatwione."); moveOn(talk); });
  const reopen = (talk: Talk) => run(talk.key, async () => { await save([talk.latest.id], { status: "new" }); setSelected(talk.latest.id); setView("open"); say("Rozmowa wróciła do obsłużenia."); });
  const setNoise = (talk: Talk) => run(talk.key, async () => {
    await saveWithUndo(talk.open, { category_keys: ["spam"] }, messages ? "Przeniesiono do reklam." : "Przeniesiono do spamu.");
    moveOn(talk);
  });
  const setClient = (talk: Talk) => run(talk.key, async () => { await save(talk.open.map(item => item.id), { category_keys: [] }); setSelected(talk.latest.id); setView("open"); say("Rozmowa czeka w „Do obsłużenia”."); });
  const setCategory = (talk: Talk, key: string) => run(talk.key, async () => {
    await saveWithUndo(talk.open, { category_keys: [key] }, `Kategoria: ${byKey.get(key)?.name || key}.`);
    if (key === "spam") moveOn(talk);
  });
  const setPaused = (talk: Talk, paused: boolean) => run(talk.key, async () => {
    // Jedna wiadomość wystarczy: serwer zmienia to w całej rozmowie i pamięta przy następnych.
    await call("/api/inbox/cases", { method: "PATCH", body: JSON.stringify({ id: talk.target.id, ai_paused: paused }) });
    change(talk.messages.map(item => item.id), () => ({ ai_paused: paused }));
    say(paused ? "AI nie będzie pisać w tej rozmowie." : "AI znowu pomaga w tej rozmowie.");
  });
  const clearNoise = () => run("noise", async () => {
    const items = noise.flatMap(talk => talk.open);
    if (items.length) await saveWithUndo(items, { status: "resolved" }, `Uporządkowano ${items.length} ${pluralPl(items.length, ["wiadomość", "wiadomości", "wiadomości"])}.`);
  });

  const process = async (talk: Talk) => {
    const payload = await call<{ case: InboxCase; result: { message: string } }>(`/api/inbox/cases/${talk.target.id}/process`, { method: "POST" });
    if (payload.case) change([payload.case.id], () => payload.case);
    setTaught(list => { if (!list.has(talk.key)) return list; const next = new Set(list); next.delete(talk.key); return next; });
    clearDraft(talk);
    return payload;
  };
  const write = (talk: Talk) => run(talk.key, async () => {
    const payload = await process(talk);
    // Gotowy szkic widać od razu w polu odpowiedzi. Komunikat jest potrzebny tylko wtedy, gdy go nie ma.
    if (payload.case?.reply_status !== "suggested") say(payload.result?.message || "Gotowe.");
  });
  const teach = (talk: Talk) => run(talk.key, async () => {
    const form = knowledge[talk.key] || { title: talk.target.important_reason.slice(0, 160), content: "" };
    await call("/api/knowledge", { method: "POST", body: JSON.stringify({ title: form.title.trim().slice(0, 160), content: form.content.trim(), appliesTo: ["general"], caseId: talk.target.id }) });
    setKnowledge(list => { const next = { ...list }; delete next[talk.key]; return next; });
    setTaught(list => new Set(list).add(talk.key));
    const payload = await process(talk).catch((cause: unknown) => { throw new Error(`Informacja jest już zapisana, ale odpowiedź nie powstała. ${errorText(cause, "Spróbuj ponownie za chwilę.")}`); });
    say(`AI zapamiętało tę informację. ${payload.result?.message || ""}`.trim());
  });

  /** Wolne terminy z kalendarza wstawione do odpowiedzi, bez AI. */
  const addTerms = (talk: Talk) => run(talk.key, async () => {
    const { text } = await call<{ text: string }>(`/api/inbox/cases/${talk.target.id}/terms`);
    setDrafts(list => { const draft = (list[talk.key] ?? talk.draft?.reply_draft ?? "").trimEnd(); return { ...list, [talk.key]: draft ? `${draft}\n\n${text}` : `Dzień dobry!\n${text}` }; });
  });
  const bookVisit = (talk: Talk) => {
    const { target } = talk, { name, email, phone } = senderContact(target.sender, target.channel), said = (talk.open.length ? talk.open : [target]).map(item => readOf(item).text).join("\n");
    rememberDraft({ caseId: target.id, name: name || names.get(target.sender) || "", ...(email ? { email } : {}), ...(phone ? { phone: formatPhone(phone) } : {}), question: `${target.subject || ""}\n${said}` });
    router.push("/calendar?nowa=1");
  };

  const sendReply = (talk: Talk) => run(talk.key, async () => {
    const { target } = talk, body = draftOf(talk).trim(), comment = isCommentChannel(target.channel);
    if (!body) throw new Error("Wpisz treść odpowiedzi.");
    if (!await ask(comment ? `Opublikować odpowiedź pod komentarzem (${CHANNEL_SHORT[target.channel]})? Zobaczą ją wszyscy.` : `Wysłać odpowiedź do: ${senderLabel(target, names)}?`)) return;
    await call(`/api/inbox/cases/${target.id}/reply`, { method: "POST", body: JSON.stringify({ body, confirmed: true }) });
    // Jedna odpowiedź zamyka też wcześniejsze wiadomości tej osoby, tak samo jak na serwerze.
    const earlier = new Set(answeredWith(target, talk.messages).map(item => item.id));
    change([target.id, ...earlier], item => item.id === target.id ? { reply_status: "sent", status: "resolved", reply_draft: body, last_error_code: null, updated_at: new Date().toISOString() } : { status: "resolved" });
    clearDraft(talk); setSelected(target.id);
    say(comment ? "Odpowiedź opublikowana." : "Odpowiedź wysłana.");
  });
  const scheduleReply = (talk: Talk) => run(talk.key, async () => {
    const { target } = talk, body = draftOf(talk).trim(), sendAt = warsawInputToIso(planAt);
    if (!body) throw new Error("Wpisz treść odpowiedzi.");
    if (!sendAt || Date.parse(sendAt) < Date.now() - 60000) throw new Error("Wybierz termin w przyszłości.");
    await call("/api/inbox/scheduled", { method: "POST", body: JSON.stringify({ channel: target.channel, caseId: target.id, body, sendAt }) });
    change([target.id], () => ({ reply_draft: body, reply_status: "approved" }));
    setPlanning(""); clearDraft(talk);
    await loadScheduled();
    say(`Wyślemy ${plannedWhen(sendAt)}.`);
  });

  const cancelScheduled = (entry: Scheduled, talkKey = entry.id) => run(talkKey, async () => {
    if (!await ask("Anulować zaplanowaną wysyłkę? Treść zostanie w rozmowie jako szkic.")) return;
    await call("/api/inbox/scheduled", { method: "PATCH", body: JSON.stringify({ id: entry.id, action: "cancel" }) });
    if (entry.case_id) change([entry.case_id], () => ({ reply_status: "suggested" }));
    await loadScheduled();
    say("Wysyłka anulowana.");
  });
  // Błąd zostaje w edytorze (rzucamy go dalej), więc nie używamy run(), który go połyka.
  async function editScheduled(entry: Scheduled, changes: { body: string; subject?: string; sendAt: string }) {
    await call("/api/inbox/scheduled", { method: "PATCH", body: JSON.stringify({ id: entry.id, action: "edit", ...changes }) });
    await loadScheduled();
    say(`Zapisano. Wyślemy ${plannedWhen(changes.sendAt)}.`);
  }
  const retryScheduled = (entry: Scheduled) => run(entry.id, async () => {
    if (entry.error_code === "send_outcome_unknown" && !await ask("Nie wiemy, czy ta wiadomość już doszła. Sprawdź w skrzynce „Wysłane”. Wysłać ją jeszcze raz?")) return;
    await call("/api/inbox/scheduled", { method: "PATCH", body: JSON.stringify({ id: entry.id, action: "retry" }) });
    await loadScheduled();
    say("Spróbujemy wysłać jeszcze raz w ciągu minuty.");
  });

  const exclude = (talk: Talk) => run(talk.key, async () => {
    if (!await ask(`Nie ingerować w rozmowy z: ${senderLabel(talk.latest, names)}?\n\nNowe wiadomości od tej osoby nie będą trafiać do aplikacji, a AI nie będzie ich czytać ani na nie odpisywać. Możesz to cofnąć w ustawieniach skrzynki, w części „Wyjątki”.`)) return;
    await call("/api/inbox/exclusions", { method: "POST", body: JSON.stringify({ caseId: talk.target.id }) });
    moveOn(talk);
    await loadCases();
    say("Dodano do wyjątków. Asystent nie będzie ingerował w tę rozmowę.");
  });

  const saveMode = (channel: InboxChannel, mode: InboxMode) => run(`mode-${channel}`, async () => {
    const name = channels.find(item => item.id === channel)?.name || CHANNEL_LABELS[channel];
    if (mode === "automatic" && !await ask(`Włączyć automatyczne odpowiedzi w kanale ${name}?\n\nAI wyśle odpowiedź bez Twojego potwierdzenia tylko wtedy, gdy wszystkie potrzebne informacje są w profilu firmy lub bazie wiedzy. Reklamacje, płatności i sprawy, których AI nie zna, poczekają na Ciebie w „Do obsłużenia”.${channel === "whatsapp" ? "\n\nUwaga: powyżej 1000 odpowiedzi miesięcznie Meta nalicza opłaty za wiadomości WhatsApp na Twoim koncie." : ""}`)) return;
    await call("/api/inbox/settings", { method: "POST", body: JSON.stringify({ channel, mode }) });
    setModes(list => ({ ...list, [channel]: mode }));
    say(`${name}: ${MODE_OPTIONS.find(option => option.value === mode)?.label}.`);
  });

  /** AI czyta świeżo pobrane wiadomości w tle. Gdy skończy się limit, resztę dokończy samo, gdy limit się odnowi. */
  async function readNew(caseIds: string[]) {
    try {
      const triage = await call<{ code?: string }>("/api/inbox/triage", { method: "POST", body: JSON.stringify({ caseIds: caseIds.slice(0, 16) }) });
      await refresh();
      if (triage.code) return;
      for (const id of caseIds) {
        const result = await call<{ case: InboxCase }>(`/api/inbox/cases/${id}/process`, { method: "POST", body: JSON.stringify({ respectMode: true }) });
        if (result.case) change([id], () => result.case);
      }
    } catch { /* Kolejka na serwerze i tak do nich wróci. */ }
  }
  /** „Sprawdź”: pobiera pocztę teraz i odświeża listę. Reszta ekranu działa normalnie. */
  async function sync(only?: MailChannel) {
    if (syncing) return;
    setSyncing(true);
    const mail = canManage ? connected.filter(channel => MAIL.has(channel.id) && (!only || channel.id === only)) : [], ids: string[] = [];
    let added = 0, problem = "";
    for (const channel of mail) {
      try {
        const payload = await call<{ added: number; caseIds: string[] }>("/api/inbox/sync", { method: "POST", body: JSON.stringify({ channel: channel.id }) });
        added += payload.added || 0; ids.push(...(payload.caseIds || []));
      } catch (cause) { problem = errorText(cause, "Nie udało się sprawdzić poczty."); }
    }
    try { await refresh(); } catch (cause) { problem ||= errorText(cause, "Nie udało się odświeżyć skrzynki."); }
    setSyncing(false);
    if (problem) sayError(problem);
    else say(added ? `Nowe wiadomości: ${added}. AI już je czyta.` : "Nie ma nic nowego.");
    if (ids.length) void readNew(ids);
  }
  const showOlder = () => run("older", async () => { doneRef.current = doneCount + DONE_STEP; setDoneCount(doneRef.current); await loadCases(); });

  const composeChannels = connected.filter(channel => SENDABLE_NEW.includes(channel.id));
  /** Kolejna wiadomość do osoby, której już odpisaliśmy. Tylko tam, gdzie firma może napisać pierwsza. */
  function writeAgain(talk: Talk): ComposeTo | null {
    const { target } = talk, { email, phone } = senderContact(target.sender, target.channel), recipient = email || phone || "";
    // Gmail połączony hasłem aplikacji to inny kanał niż ten, którym przyszła starsza wiadomość.
    const channel = composeChannels.find(entry => entry.id === target.channel) || (MAIL.has(target.channel) ? composeChannels.find(entry => MAIL.has(entry.id)) : undefined);
    return channel && recipient ? { channel: channel.id, recipient, subject: target.subject ? `Re: ${baseSubject(target.subject)}` : "" } : null;
  }

  const tabs: Array<{ key: View; label: string; count?: number; tone?: "call" | "problem" }> = [
    { key: "open", label: "Do obsłużenia", count: open.length, tone: "call" },
    ...(messages && canManage ? [{ key: "scheduled" as const, label: "Zaplanowane", count: scheduled.filter(entry => ["scheduled", "sending", "failed"].includes(entry.status)).length, tone: scheduled.some(entry => entry.status === "failed") ? "problem" as const : undefined }] : []),
    { key: "done", label: "Załatwione" },
    { key: "noise", label: messages ? "Reklamy i powiadomienia" : "Spam", count: noise.length },
  ];
  const filters: Array<[Filter, string, number]> = [["all", "Wszystkie", open.length], ["ready", "Do wysłania", ready.length], ["owner", "Do wyjaśnienia", owner.length]];

  return <div className="ws">
    {confirmDialog}
    {messages && <h1 className="sr-only">Skrzynka odbiorcza</h1>}
    {expired.length > 0 && <div className="ws-alert" role="alert">
      <p><strong>{expired.map(channel => nameOf(channel.id)).join(", ")}: połączenie wygasło.</strong>{expired.some(channel => channel.weeklyReconnect) && " To normalne: Google wymaga ponownego połączenia co 7 dni. W Integracjach połączysz go też na stałe."} Dopóki go nie odnowisz, nie odbierzemy nowych wiadomości i nie wyślemy zaplanowanych.</p>
      <Link className="primary-button" href="/integrations">Połącz ponownie</Link>
    </div>}
    {!working ? <>
      <section className="inbox-empty-state">
        <h2>{messages ? "Połącz pierwszą skrzynkę" : "Połącz Facebooka lub Instagrama, aby odpowiadać na komentarze"}</h2>
        <p>{messages ? "Wiadomości z poczty, WhatsAppa, Messengera i Instagrama trafią do jednej skrzynki, posegregowane według Twoich kategorii." : "Komentarze z połączonych stron trafią tutaj, posegregowane według Twoich kategorii."}</p>
        <Link className="primary-button" href="/integrations">Przejdź do integracji</Link>
      </section>
      <AddChannels channels={channels} />
    </> : <>
      <div className="ws-bar">
        <Tabs label="Widoki skrzynki" value={view} onChange={switchView} tabs={tabs} />
        <div className="ws-tools">
          {messages && canManage && channels.some(channel => channel.connected && MAIL.has(channel.id)) && <Link className="ws-tool" href="/inbox/waiting" aria-label="Kto czeka na odpowiedź"><AppIcon name="clock" size={17} /><span>Kto czeka</span></Link>}
          <button type="button" className="ws-tool" title="Sprawdź nowe wiadomości" aria-label="Sprawdź nowe wiadomości" disabled={syncing} onClick={() => void sync()}><AppIcon name="refresh-arrow-01" size={17} className={syncing ? "is-spinning" : ""} /><span>{syncing ? "Sprawdzam…" : "Sprawdź"}</span></button>
          <button type="button" className="ws-tool" title="Ustawienia skrzynki" aria-label="Ustawienia skrzynki" aria-pressed={view === "settings"} onClick={() => switchView(view === "settings" ? "open" : "settings")}><AppIcon name="setting-2" size={17} /><span>Ustawienia</span></button>
          {canManage && composeChannels.length > 0 && <button type="button" className="primary-button" onClick={() => setComposing(true)}><AppIcon name="add" size={18} /><span>Nowa wiadomość</span></button>}
        </div>
      </div>
      {failed && <p className="form-message error ibx-failed" role="alert">{failed} <button type="button" className="text-button" onClick={() => void load()}>Spróbuj ponownie</button></p>}

      {view === "settings" ? <InboxSettings channels={channels} connected={connected} modes={modes} canManage={canManage} busy={busy} syncing={syncing} onMode={saveMode} onSync={channel => void sync(channel)}
        categories={categories} onCategories={() => void loadSettings().catch(() => undefined)} setError={sayError} setNotice={value => { if (value) say(value); }} messages={messages} />
      : view === "scheduled" ? <ScheduledList items={scheduled} busy={busy} onCancel={entry => void cancelScheduled(entry)} onRetry={entry => void retryScheduled(entry)} onEdit={editScheduled} cases={cases} channels={channels} names={names} />
      : <>
        {view === "noise" && canManage && !needle && noise.length > 0 && <div className="ws-note"><p>Newslettery, kody, automatyczne powiadomienia i oferty handlowe. AI na nie nie odpisuje.</p>
          <button type="button" className="secondary-button" disabled={busyWith("noise")} onClick={() => void clearNoise()}>{busyWith("noise") ? "Porządkuję…" : "Oznacz wszystkie jako załatwione"}</button></div>}
        <div className={`ws-split ${opened ? "is-open" : ""}`}>
          <section className="ws-list" aria-label="Rozmowy">
            <div className="ws-list-head">
              <input type="search" className="ws-search" placeholder="Szukaj" value={query} onChange={event => setQuery(event.target.value)} aria-label="Szukaj w rozmowach" />
              {connected.length > 1 && <select value={channelFilter} onChange={event => setChannelFilter(event.target.value)} aria-label="Kanał">
                <option value="all">Wszystkie kanały</option>{connected.map(channel => <option key={channel.id} value={channel.id}>{nameOf(channel.id)}</option>)}
              </select>}
              {view === "open" && !needle && (ready.length > 0 || owner.length > 0) && <div className="ws-chips" role="group" aria-label="Pokaż">
                {filters.filter(([key, , count]) => key === "all" || count > 0).map(([key, label, count]) => <button key={key} type="button" className={activeFilter === key ? "active" : ""} aria-pressed={activeFilter === key} onClick={() => { setFilter(key); setSelected(""); }}>{label}{key !== "all" && ` (${count})`}</button>)}
              </div>}
            </div>
            <div className="ws-list-scroll">
              {!loaded ? <p className="ws-empty">Wczytuję wiadomości…</p>
                : visible.length ? <ConversationList talks={visible} currentKey={current?.key || ""} unread={talk => talk.state === "open" && seen.isNew(talk.latest)} byKey={byKey} nameOf={talk => connected.length > 1 ? nameOf(talk.latest.channel) : ""}
                  statusOf={statusOf} plannedAt={talk => planOf(talk)?.send_at} names={names} onOpen={openTalk} />
                : <div className="ws-empty"><strong>{needle ? "Nic nie znaleziono" : view === "done" ? "Nic tu jeszcze nie ma" : view === "noise" ? "Czysto" : expired.length ? "Nic nie czeka na odpowiedź" : "Wszystko obsłużone"}</strong>
                  <p>{needle ? "Spróbuj innego słowa, na przykład nazwiska albo adresu." : view === "done" ? "Tu trafią rozmowy, na które odpowiesz." : view === "noise" ? "Reklamy i automatyczne powiadomienia trafią tutaj, a nie między klientów." : expired.length ? `${expired.map(channel => nameOf(channel.id)).join(", ")}: nowe wiadomości pojawią się, gdy połączysz konto ponownie.` : messages ? "Nowe wiadomości pojawią się tutaj same." : "Nowe komentarze pojawią się tutaj same."}</p></div>}
              {(view === "done" || needle) && moreDone && <button type="button" className="ws-older" disabled={busyWith("older")} onClick={() => void showOlder()}>{busyWith("older") ? "Wczytuję…" : needle ? "Szukaj też w starszych" : "Pokaż starsze"}</button>}
            </div>
          </section>

          <section className="ws-detail" aria-label="Rozmowa">
            {!current ? <div className="ws-empty"><strong>Wybierz rozmowę</strong><p>Kliknij ją na liście, żeby przeczytać i odpowiedzieć.</p></div>
              : <ConversationView key={current.key} talk={current} status={statusOf(current)} names={names} byKey={byKey} categories={categories} canManage={canManage} messages={messages} busy={busyWith(current.key)} problem={problems[current.key]} taught={taught.has(current.key)}
                draft={draftOf(current)} onDraft={value => setDrafts(list => ({ ...list, [current.key]: value }))}
                form={knowledge[current.key] || { title: current.target.important_reason.slice(0, 160), content: "" }} onForm={value => setKnowledge(list => ({ ...list, [current.key]: value }))}
                planned={planOf(current)} planning={planning === current.key} planAt={planAt} onPlanAt={setPlanAt} onPlanToggle={() => setPlanning(planning === current.key ? "" : current.key)} onSchedule={() => void scheduleReply(current)} onCancelPlanned={entry => void cancelScheduled(entry, current.key)}
                onBack={() => setOpened(false)} onSend={() => void sendReply(current)} onProcess={() => void write(current)} onTeach={() => void teach(current)} onExclude={() => void exclude(current)}
                onDone={() => void setDone(current)} onReopen={() => void reopen(current)} onNoise={() => void setNoise(current)} onClient={() => void setClient(current)} onCategory={key => void setCategory(current, key)} onPause={paused => void setPaused(current, paused)}
                onWriteAgain={writeAgain(current) ? () => setComposing(writeAgain(current)) : undefined}
                visit={messages && bookLabel ? { label: bookLabel, onBook: () => bookVisit(current), onTerms: () => void addTerms(current) } : null}
                review={messages && reviewUrl ? { businessName, url: reviewUrl } : null} askForReviewLink={messages && !reviewUrl}
                fromAccount={channels.find(channel => channel.id === current.target.channel)?.account} channelName={channels.find(channel => channel.id === current.target.channel)?.name} />}
          </section>
        </div>
      </>}
    </>}
    {composing && <Composer channels={composeChannels} later={view === "scheduled"} to={composing === true ? null : composing} onClose={() => setComposing(null)} onPlanned={async text => { setComposing(null); say(text); await loadScheduled(); }} />}
    {working && view === "settings" && <AddChannels channels={channels.filter(channel => !channel.connected && !channel.expired && !channel.older)} />}
  </div>;
}
