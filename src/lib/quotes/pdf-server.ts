import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { LOGO_BUCKET } from "@/lib/company/logo.mjs";
import { fetchPublic, readBytes } from "@/lib/company/web-page.mjs";
import { buildQuotePdf } from "@/lib/quotes/pdf.mjs";
import { loadPricing, quoteLink, type QuoteRow } from "@/lib/quotes/server";

const MAX_LINKED_LOGO = 1_500_000;
let fontCache: { regular: Uint8Array; bold: Uint8Array } | null = null;

async function loadAsset(path: string, requestUrl: string) {
  const url = new URL(path, requestUrl);
  const response = await fetch(url);
  if (!response.ok) throw new Error("font_unavailable");
  return new Uint8Array(await response.arrayBuffer());
}

/** Wgrane logo czytamy prosto z plików firmy: serwer nie musi pytać o nie samego siebie. */
async function loadLogo(service: SupabaseClient, path: string | null | undefined, url: string | null) {
  if (path) {
    const { data } = await service.storage.from(LOGO_BUCKET).download(path);
    if (data) return { bytes: new Uint8Array(await data.arrayBuffer()), type: path.endsWith(".png") ? "png" as const : "jpg" as const };
  }
  if (!url || !url.startsWith("https://")) return null;
  try {
    const response = (await fetchPublic(url, { signal: AbortSignal.timeout(4000) }))?.response, type = response?.headers.get("content-type") || "";
    if (!response?.ok || !/image\/(png|jpe?g)/.test(type)) return null;
    const bytes = await readBytes(response, MAX_LINKED_LOGO + 1);
    return bytes.length <= MAX_LINKED_LOGO ? { bytes, type: type.includes("png") ? "png" as const : "jpg" as const } : null;
  } catch { return null; }
}

export async function renderQuotePdf(service: SupabaseClient, quote: QuoteRow, requestUrl: string) {
  fontCache ||= { regular: await loadAsset("/fonts/NotoSans-Regular.ttf", requestUrl), bold: await loadAsset("/fonts/NotoSans-Bold.ttf", requestUrl) };
  const [{ settings }, { data: profile }] = await Promise.all([
    loadPricing(service, quote.organization_id),
    service.from("business_profiles").select("business_name,address,phone,business_email,logo_path").eq("organization_id", quote.organization_id).maybeSingle(),
  ]);
  return buildQuotePdf({
    quote: quote as unknown as Record<string, unknown> & { number: string },
    company: { name: profile?.business_name || "", address: profile?.address || "", phone: profile?.phone || "", email: profile?.business_email || "", taxId: settings.taxId, bankAccount: settings.bankAccount },
    settings, fonts: fontCache, logo: await loadLogo(service, profile?.logo_path, settings.logoUrl), link: ["wyslana", "otwarta"].includes(quote.status) ? quoteLink(quote.id) : "",
  });
}

export function pdfResponse(bytes: Uint8Array, number: string) {
  const filename = `oferta-${number.replace(/[^A-Za-z0-9]+/g, "-")}.pdf`;
  return new Response(bytes as unknown as BodyInit, { headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${filename}"`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
}
