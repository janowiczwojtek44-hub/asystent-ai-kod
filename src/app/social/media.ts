import type { createClient } from "@/lib/supabase/client";

export type Asset = { id: string; storage_path: string; mime_type: string; byte_size: number; asset_name: string; description: string; categories: string[]; tags: string[]; /** Podpisany link, ważny kilka minut. */ preview?: string };
export type PostMedia = Pick<Asset, "id" | "asset_name" | "mime_type" | "preview">;
type Client = ReturnType<typeof createClient>;

const bucket = "organization-media";
const allowedTypes = new Set(["image/jpeg", "image/png", "image/webp", "image/gif", "video/mp4", "video/quicktime"]);
const maxSize = 100 * 1024 * 1024;
export const ACCEPTED_MEDIA = [...allowedTypes].join(",");
export const isImage = (asset: Pick<Asset, "mime_type">) => asset.mime_type.startsWith("image/");

/** Materiały z galerii firmy razem z linkami do podglądu. Linki do wszystkich plików bierzemy jednym zapytaniem. */
export async function loadAssets(supabase: Client, organizationId: string, ids?: string[]): Promise<Asset[]> {
  let query = supabase.from("social_media_assets").select("id,storage_path,mime_type,byte_size,asset_name,description,categories,tags").eq("organization_id", organizationId);
  if (ids) query = query.in("id", ids);
  const { data, error } = await query.order("created_at", { ascending: false });
  if (error) throw new Error("Nie udało się wczytać galerii. Odśwież stronę za chwilę.");
  if (!data?.length) return [];
  const { data: links } = await supabase.storage.from(bucket).createSignedUrls(data.map(asset => asset.storage_path), 600);
  const previews = new Map((links || []).map(link => [link.path, link.signedUrl]));
  return data.map(asset => ({ ...asset, preview: previews.get(asset.storage_path) || undefined }));
}

/** Pierwsze zdjęcie każdego posta, do podglądu wśród innych postów. */
export async function loadCovers(supabase: Client, organizationId: string, postIds: string[]): Promise<Record<string, PostMedia>> {
  if (!postIds.length) return {};
  const { data } = await supabase.from("social_post_media").select("post_id,asset_id").eq("organization_id", organizationId).in("post_id", postIds).order("position");
  if (!data?.length) return {};
  const assets = new Map((await loadAssets(supabase, organizationId, [...new Set(data.map(link => link.asset_id))])).map(asset => [asset.id, asset])), covers: Record<string, PostMedia> = {};
  for (const link of data) { const asset = assets.get(link.asset_id); if (asset && !covers[link.post_id]) covers[link.post_id] = asset; }
  return covers;
}

/** Dodaje pliki do galerii. Gdy któryś się nie nadaje, nie wysyłamy żadnego. Zwraca identyfikatory dodanych. */
export async function uploadAssets(supabase: Client, organizationId: string, files: File[]): Promise<string[]> {
  for (const file of files) {
    if (!allowedTypes.has(file.type)) throw new Error(`Tego pliku nie dodamy: ${file.name}. Wybierz zdjęcie JPEG, PNG, WebP, GIF albo film MP4 lub MOV.`);
    if (file.size <= 0 || file.size > maxSize) throw new Error(`Plik może mieć najwyżej 100 MB: ${file.name}`);
  }
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Zaloguj się ponownie, aby dodać pliki.");
  const added: string[] = [];
  for (const file of files) {
    const extension = file.name.split(".").pop()?.toLowerCase().replace(/[^a-z0-9]/g, "") || "bin";
    const storagePath = `${organizationId}/${crypto.randomUUID()}.${extension}`;
    const { error: uploadError } = await supabase.storage.from(bucket).upload(storagePath, file, { contentType: file.type, upsert: false });
    if (uploadError) throw new Error(`Nie udało się przesłać pliku ${file.name}. Spróbuj ponownie.`);
    const { data: row, error: rowError } = await supabase.from("social_media_assets").insert({ organization_id: organizationId, storage_path: storagePath, mime_type: file.type, byte_size: file.size, asset_name: file.name.slice(0, 255), created_by: user.id }).select("id").single();
    if (rowError || !row) {
      await supabase.storage.from(bucket).remove([storagePath]);
      throw new Error(`Nie udało się zapisać pliku ${file.name} w galerii. Spróbuj ponownie.`);
    }
    added.push(row.id);
  }
  return added;
}

/** Usuwa pliki z galerii. Zwraca te, które naprawdę zniknęły. */
export async function removeAssets(supabase: Client, organizationId: string, assets: Asset[]): Promise<string[]> {
  const removed: string[] = [];
  for (const asset of assets) {
    const { error: storageError } = await supabase.storage.from(bucket).remove([asset.storage_path]);
    if (storageError) continue;
    const { error: rowError } = await supabase.from("social_media_assets").delete().eq("organization_id", organizationId).eq("id", asset.id);
    if (!rowError) removed.push(asset.id);
  }
  return removed;
}
