"use client";

import { useMemo, useRef, useState, type ChangeEvent } from "react";
import { createClient } from "@/lib/supabase/client";
import { errorText } from "@/lib/ui/error-text.mjs";

/** Zdjęcie wybrane do posta: zapisane w galerii firmy (id) i gotowe do zmniejszenia dla AI. */
export type PickedPhoto = { id: string; name: string; preview: string; blob: Blob };

const bucket = "organization-media";
const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const MAX_SIZE = 25 * 1024 * 1024;
type GalleryImage = { id: string; storage_path: string; mime_type: string; asset_name: string; preview?: string };

export default function PhotoPicker({ organizationId, photo, onChange, disabled }: {
  organizationId: string; photo: PickedPhoto | null; onChange: (photo: PickedPhoto | null) => void; disabled?: boolean;
}) {
  const supabase = useMemo(() => createClient(), []);
  const fileInput = useRef<HTMLInputElement>(null);
  const [gallery, setGallery] = useState<GalleryImage[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function upload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    setError("");
    if (!file) return;
    if (!IMAGE_TYPES.has(file.type)) { setError("Dodaj zdjęcie JPEG, PNG lub WebP."); return; }
    if (file.size > MAX_SIZE) { setError("Zdjęcie może mieć najwyżej 25 MB."); return; }
    setBusy(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error("Zaloguj się ponownie, aby dodać zdjęcie.");
      const extension = file.type === "image/png" ? "png" : file.type === "image/webp" ? "webp" : "jpg";
      const storagePath = `${organizationId}/${crypto.randomUUID()}.${extension}`;
      const { error: uploadError } = await supabase.storage.from(bucket).upload(storagePath, file, { contentType: file.type, upsert: false });
      if (uploadError) throw new Error("Nie udało się przesłać zdjęcia. Spróbuj ponownie.");
      const { data: row, error: rowError } = await supabase.from("social_media_assets")
        .insert({ organization_id: organizationId, storage_path: storagePath, mime_type: file.type, byte_size: file.size, asset_name: file.name.slice(0, 255), created_by: user.id })
        .select("id").single();
      if (rowError || !row) {
        await supabase.storage.from(bucket).remove([storagePath]);
        throw new Error("Nie udało się zapisać zdjęcia w galerii.");
      }
      onChange({ id: row.id, name: file.name, preview: URL.createObjectURL(file), blob: file });
      setGallery(null);
    } catch (cause) { setError(errorText(cause, "Nie udało się dodać zdjęcia.")); }
    finally { setBusy(false); }
  }

  async function openGallery() {
    if (gallery) { setGallery(null); return; }
    setError(""); setBusy(true);
    try {
      const { data, error: queryError } = await supabase.from("social_media_assets").select("id,storage_path,mime_type,asset_name")
        .eq("organization_id", organizationId).in("mime_type", [...IMAGE_TYPES]).order("created_at", { ascending: false }).limit(24);
      if (queryError) throw new Error("Galeria jest teraz niedostępna.");
      const rows = await Promise.all((data || []).map(async asset => {
        const { data: signed } = await supabase.storage.from(bucket).createSignedUrl(asset.storage_path, 600);
        return { ...asset, preview: signed?.signedUrl };
      }));
      setGallery(rows.filter(row => row.preview));
    } catch (cause) { setError(errorText(cause, "Nie udało się wczytać galerii.")); }
    finally { setBusy(false); }
  }

  async function pick(asset: GalleryImage) {
    if (!asset.preview) return;
    setError(""); setBusy(true);
    try {
      const response = await fetch(asset.preview);
      if (!response.ok) throw new Error("Nie udało się pobrać zdjęcia z galerii.");
      const blob = await response.blob();
      onChange({ id: asset.id, name: asset.asset_name, preview: URL.createObjectURL(blob), blob });
      setGallery(null);
    } catch (cause) { setError(errorText(cause, "Nie udało się wybrać zdjęcia.")); }
    finally { setBusy(false); }
  }

  return <div className="photo-picker">
    <span className="photo-picker-label">Zdjęcie do posta <small>(opcjonalnie)</small></span>
    {photo ? <div className="photo-picker-selected">
      {/* eslint-disable-next-line @next/next/no-img-element -- podgląd lokalnego pliku lub podpisanego linku */}
      <img src={photo.preview} alt="Wybrane zdjęcie do posta" />
      <span>{photo.name}</span>
      <button type="button" className="text-button" onClick={() => onChange(null)} disabled={disabled}>Usuń zdjęcie</button>
    </div> : <div className="photo-picker-actions">
      <button type="button" className="secondary-button" onClick={() => fileInput.current?.click()} disabled={disabled || busy}>{busy ? "Dodaję…" : "Dodaj zdjęcie"}</button>
      <button type="button" className="secondary-button" onClick={openGallery} disabled={disabled || busy} aria-expanded={Boolean(gallery)}>{gallery ? "Zamknij galerię" : "Wybierz z galerii"}</button>
      <input ref={fileInput} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={upload} />
    </div>}
    {gallery && (gallery.length ? <div className="photo-picker-grid" role="list" aria-label="Zdjęcia z galerii">
      {gallery.map(asset => <button key={asset.id} type="button" role="listitem" onClick={() => pick(asset)} disabled={busy} aria-label={`Wybierz ${asset.asset_name}`}>
        {/* eslint-disable-next-line @next/next/no-img-element -- miniatura z podpisanego linku */}
        <img src={asset.preview} alt="" loading="lazy" />
      </button>)}
    </div> : <small className="field-hint">W galerii nie ma jeszcze zdjęć. Dodaj zdjęcie z telefonu lub komputera.</small>)}
    <small className="field-hint">AI opisze to, co widać na zdjęciu. Zdjęcie trafia do dostawcy AI — nie dodawaj twarzy klientów bez ich zgody.</small>
    {error && <div className="form-message error" role="alert">{error}</div>}
  </div>;
}
