import { redirect } from "next/navigation";
import OrganizationSelectionRequired from "@/app/organization-selection-required";
import AppShell from "@/app/app-shell";
import InboxWorkspace, { type ChannelInfo } from "@/app/inbox/inbox-workspace";
import { getWorkspaceContext } from "@/lib/supabase/workspace";
import { createClient } from "@/lib/supabase/server";
import { googleReconnectsWeekly } from "@/lib/integrations/gmail-access.mjs";
import { isGmailByPassword } from "@/lib/integrations/mailbox.mjs";
import { wordsFor } from "@/lib/trades/presets.mjs";

export const metadata = { title: "Skrzynka odbiorcza" };
export const dynamic = "force-dynamic";

export default async function InboxPage({ searchParams }: { searchParams: Promise<{ case?: string | string[] }> }) {
  const context = await getWorkspaceContext();
  if (context.status === "ambiguous") return <OrganizationSelectionRequired />;
  if (context.status === "incomplete") return redirect("/onboarding");
  if (context.status !== "ready") return redirect("/");
  const supabase = await createClient();
  const [{ data: integrations }, { data: metaPages }, { data: whatsappNumber }, { data: profile }, { data: booking }] = await Promise.all([
    supabase!.from("organization_integrations").select("provider,connection_status,provider_account_email,provider_account_name").eq("organization_id", context.organizationId),
    supabase!.from("organization_meta_pages").select("page_name,instagram_account_id,instagram_username").eq("organization_id", context.organizationId).eq("is_available", true),
    supabase!.from("organization_whatsapp_numbers").select("display_phone_number,verified_name").eq("organization_id", context.organizationId).maybeSingle(),
    supabase!.from("business_profiles").select("google_review_url").eq("organization_id", context.organizationId).maybeSingle(),
    supabase!.from("booking_settings").select("trade").eq("organization_id", context.organizationId).maybeSingle<{ trade: string }>(),
  ]);
  type Row = { provider: string; connection_status: string; provider_account_email: string | null; provider_account_name: string | null };
  const rows = (integrations || []) as Row[];
  const find = (provider: string) => rows.find(row => row.provider === provider && row.connection_status === "connected");
  const expired = (provider: string) => rows.some(row => row.provider === provider && row.connection_status === "reauthorization_required");
  const pages = (metaPages || []) as Array<{ page_name: string; instagram_account_id: string | null; instagram_username: string }>;
  const metaReady = Boolean(find("meta") && pages.length);
  const instagram = pages.find(page => page.instagram_account_id);
  // Gmail połączony hasłem aplikacji zapisuje nowe maile w kanale „imap_email”. Starsze rozmowy z tego konta zostają w kanale „gmail”.
  const steadyGmail = rows.find(isGmailByPassword), olderGmail = Boolean(steadyGmail) && !find("google_gmail");
  const outlookAvailable = Boolean(process.env.MICROSOFT_CLIENT_ID?.trim() && process.env.MICROSOFT_CLIENT_SECRET?.trim());
  const allChannels: ChannelInfo[] = [
    { id: "gmail", connected: Boolean(find("google_gmail")), expired: !olderGmail && expired("google_gmail"), weeklyReconnect: googleReconnectsWeekly(process.env), older: olderGmail,
      account: (find("google_gmail") || steadyGmail)?.provider_account_email || undefined, hint: "Połącz Gmail, aby AI segregowało maile i przygotowywało odpowiedzi." },
    { id: "other_email", connected: Boolean(find("microsoft_outlook")), expired: expired("microsoft_outlook"), account: find("microsoft_outlook")?.provider_account_email || undefined, hint: "Połącz Outlook lub Microsoft 365, aby obsługiwać drugą skrzynkę mailową." },
    { id: "imap_email", name: steadyGmail ? "Gmail" : undefined, connected: Boolean(find("imap_mail")), expired: expired("imap_mail"), account: find("imap_mail")?.provider_account_email || undefined, hint: "Połącz skrzynkę Yahoo, WP, Onet, Interia, o2, iCloud lub inną — wystarczy adres i hasło aplikacji." },
    { id: "whatsapp", connected: Boolean(find("whatsapp") && whatsappNumber), account: whatsappNumber ? [whatsappNumber.verified_name, whatsappNumber.display_phone_number].filter(Boolean).join(", ") : undefined, hint: "Połącz numer WhatsApp Business, aby AI odpowiadało klientom na WhatsAppie." },
    { id: "messenger", connected: metaReady, expired: expired("meta"), account: pages[0]?.page_name, hint: "Połącz stronę na Facebooku, aby odbierać wiadomości z Messengera." },
    { id: "instagram_dm", connected: metaReady && Boolean(instagram), account: instagram ? `@${instagram.instagram_username}` : undefined, hint: "Połącz konto Instagram Professional przez Meta, aby odbierać wiadomości Direct." },
  ];
  const requested = (await searchParams).case;
  const caseId = typeof requested === "string" && /^[0-9a-f-]{36}$/i.test(requested) ? requested : undefined;
  const channels = allChannels.filter(channel => channel.id !== "other_email" || channel.connected || outlookAvailable);
  return <AppShell {...context} activePath="/inbox"><div className="content module-page">
    <InboxWorkspace variant="messages" channels={channels} canManage={["owner", "admin"].includes(context.role)} initialCaseId={caseId}
      reviewUrl={(profile as { google_review_url?: string | null } | null)?.google_review_url || null} businessName={context.businessName}
      bookLabel={booking ? `Zapisz ${wordsFor(booking.trade).acc}` : ""} />
  </div></AppShell>;
}
