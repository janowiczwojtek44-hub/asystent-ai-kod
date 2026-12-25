/** Shared (client + server) definitions of inbox channels and processing modes. */

export const MESSAGE_CHANNELS = ["gmail", "other_email", "imap_email", "whatsapp", "messenger", "instagram_dm"] as const;
export const COMMENT_CHANNELS = ["facebook_comments", "instagram_comments"] as const;
export const INBOX_CHANNELS = [...MESSAGE_CHANNELS, ...COMMENT_CHANNELS] as const;
export type InboxChannel = typeof INBOX_CHANNELS[number];

export const INBOX_MODES = ["off", "triage", "suggest", "automatic"] as const;
export type InboxMode = typeof INBOX_MODES[number];

export const CHANNEL_LABELS: Record<InboxChannel, string> = {
  gmail: "Gmail",
  other_email: "Outlook / Microsoft 365",
  imap_email: "Inna poczta (Yahoo, WP, Onet…)",
  whatsapp: "WhatsApp",
  messenger: "Messenger",
  instagram_dm: "Instagram Direct",
  facebook_comments: "Komentarze Facebook",
  instagram_comments: "Komentarze Instagram",
};

export const CHANNEL_SHORT: Record<InboxChannel, string> = {
  gmail: "Gmail", other_email: "Outlook", imap_email: "Poczta", whatsapp: "WhatsApp", messenger: "Messenger", instagram_dm: "Instagram",
  facebook_comments: "Facebook", instagram_comments: "Instagram",
};

export const MODE_OPTIONS: Array<{ value: InboxMode; label: string; description: string }> = [
  { value: "off", label: "Wyłączone", description: "Wiadomości są tylko zapisywane w skrzynce. AI nic nie robi." },
  { value: "triage", label: "Tylko segregowanie", description: "AI przypisuje każdą wiadomość do Twoich kategorii i ustala priorytet." },
  { value: "suggest", label: "Segregowanie + szkic odpowiedzi", description: "AI segreguje i przygotowuje odpowiedź, którą zatwierdzasz jednym kliknięciem." },
  { value: "automatic", label: "Segregowanie + automatyczna odpowiedź", description: "AI odpowiada samo, gdy zna odpowiedź. Czego nie wie, czeka na Ciebie w „Do obsłużenia”." },
];

export function isCommentChannel(channel: string) {
  return channel === "facebook_comments" || channel === "instagram_comments";
}

/** Marker stored in inbox_cases.last_error_code for cases the AI could not answer. */
export const MISSING_KNOWLEDGE_CODE = "ai_missing_knowledge";

/** Knowledge scope matching a channel (organization_ai_knowledge.applies_to). */
export function knowledgeScopeForChannel(channel: string) {
  return channel === "other_email" ? "other_email" : channel;
}

/** Kolor kanału (rozpoznawalny znak marki), używany w kropkach i plakietkach. */
export const CHANNEL_COLOR: Record<InboxChannel, string> = {
  gmail: "#EA4335", other_email: "#0F6CBD", imap_email: "#6E7C77", whatsapp: "#1DAA61", messenger: "#0866FF",
  instagram_dm: "#D62976", facebook_comments: "#0866FF", instagram_comments: "#D62976",
};
