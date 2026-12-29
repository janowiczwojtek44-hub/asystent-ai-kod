import { isImage, type Asset } from "@/app/social/media";
import { resizeForAi } from "@/lib/content/image-resize";
import { PHOTOS_AT_ONCE } from "@/lib/content/photo-descriptions.mjs";

const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
/** AI ogląda małą kopię: do opisu wystarczy, a przy wielu zdjęciach nie zużywa pakietu danych. */
const SMALL = [[896, .76], [640, .65]] as const;
export const needsDescription = (asset: Asset) => isImage(asset) && !asset.description;

async function smallCopy(asset: Asset, file?: File) {
  try {
    if (file) return await resizeForAi(file, SMALL);
    const response = asset.preview ? await fetch(asset.preview) : null;
    return response?.ok ? await resizeForAi(await response.blob(), SMALL) : null;
  } catch { return null; }
}

async function ask(photos: Array<{ id: string; image: unknown }>): Promise<Record<string, string>> {
  for (let attempt = 0; ; attempt++) {
    const response = await fetch("/api/social/media/describe", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ photos }) });
    const data = await response.json().catch(() => ({})) as { descriptions?: Record<string, string>; error?: string; code?: string };
    if (response.ok) return data.descriptions || {};
    // Asystent robi teraz coś innego dla tej samej osoby, np. pisze odpowiedź: czekamy, aż skończy.
    if (data.code !== "ai_concurrency_guard" || attempt >= 6) throw new Error(data.error || "AI nie opisało zdjęć. Spróbuj ponownie za chwilę.");
    await pause(4000);
  }
}

/** Opisuje zdjęcia po kilka naraz. Gotowe opisy oddaje od razu, więc przerwanie w połowie niczego nie gubi. Zwraca, ile się udało. */
export async function describePhotos(assets: Asset[], files: Map<string, File>, onBatch: (ids: string[], descriptions: Record<string, string>) => void) {
  let described = 0;
  for (let from = 0; from < assets.length; from += PHOTOS_AT_ONCE) {
    const batch = assets.slice(from, from + PHOTOS_AT_ONCE);
    const photos = (await Promise.all(batch.map(async asset => ({ id: asset.id, image: await smallCopy(asset, files.get(asset.id)) })))).filter(photo => photo.image);
    const descriptions = photos.length ? await ask(photos) : {};
    described += Object.keys(descriptions).length;
    onBatch(batch.map(asset => asset.id), descriptions);
  }
  return described;
}
