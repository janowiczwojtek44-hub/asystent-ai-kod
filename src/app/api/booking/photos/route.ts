import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { jpegSize, MAX_PHOTOS, photoPath, photoPaths, PHOTO_SIZES } from "@/lib/booking/photos.mjs";
import { getVisitsActor } from "@/lib/booking/server";
import { LOGO_BUCKET } from "@/lib/company/logo.mjs";
import { hasSameOrigin } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const fail = (error: string, status: number) => NextResponse.json({ error }, { status });
const target = z.object({ kind: z.enum(["service", "resource"]), item: z.string().uuid(), id: z.string().uuid() });
/** Dwa rozmiary jednego zdjęcia i kilka krótkich pól formularza. */
const MAX_REQUEST = PHOTO_SIZES.large.bytes + PHOTO_SIZES.small.bytes + 10_000;

async function readJpeg(file: FormDataEntryValue | null | undefined, size: { side: number; bytes: number }) {
  if (!(file instanceof Blob) || file.size > size.bytes) return null;
  const bytes = new Uint8Array(await file.arrayBuffer()), dimensions = jpegSize(bytes);
  return dimensions && Math.max(dimensions.width, dimensions.height) <= size.side ? { bytes, ...dimensions } : null;
}

/** Jedno zdjęcie naraz, w dwóch rozmiarach przygotowanych przez przeglądarkę. Numer też nadaje przeglądarka, więc ponowiona próba nie doda drugiej kopii. */
export async function POST(request: NextRequest) {
  if (!hasSameOrigin(request)) return fail("Nieprawidłowe źródło żądania.", 403);
  if (Number(request.headers.get("content-length")) > MAX_REQUEST) return fail("To zdjęcie jest za duże.", 413);
  const actor = await getVisitsActor();
  if (!actor.ok) return fail(actor.message, actor.status);
  const form = await request.formData().catch(() => null), parsed = target.safeParse({ kind: form?.get("kind"), item: form?.get("item"), id: form?.get("id") });
  const [large, small] = await Promise.all([readJpeg(form?.get("large"), PHOTO_SIZES.large), readJpeg(form?.get("small"), PHOTO_SIZES.small)]);
  if (!parsed.success || !large || !small) return fail("Tego zdjęcia nie da się zapisać. Wybierz inne, najlepiej JPG.", 400);

  const { supabase, organizationId } = actor, { kind, item, id } = parsed.data, column = kind === "service" ? "service_id" : "resource_id", { width, height } = large, saved = { photo: { id, width, height } };
  const { data: known, error: readError } = await supabase.from("booking_photos").select("id,position").eq("organization_id", organizationId).or(`${column}.eq.${item},id.eq.${id}`);
  if (readError) return fail("Nie udało się zapisać zdjęcia. Spróbuj ponownie za chwilę.", 503);
  if (known.some(photo => photo.id === id)) return NextResponse.json(saved);
  if (known.length >= MAX_PHOTOS) return fail(`Do jednej pozycji możesz dodać najwyżej ${MAX_PHOTOS} zdjęć.`, 409);

  const files = supabase.storage.from(LOGO_BUCKET), options = { contentType: "image/jpeg", upsert: true };
  const uploads = await Promise.all([files.upload(photoPath(organizationId, id), large.bytes, options), files.upload(photoPath(organizationId, id, true), small.bytes, options)]);
  const { error } = uploads.some(result => result.error) ? { error: { code: "storage" } }
    : await supabase.from("booking_photos").insert({ id, organization_id: organizationId, [column]: item, position: Math.max(-1, ...known.map(photo => photo.position as number)) + 1, width, height });
  if (error && error.code !== "23505") {
    await files.remove(photoPaths(organizationId, [id]));
    return error.code === "23503" ? fail("Tej pozycji już nie ma. Odśwież stronę.", 404) : fail("Nie udało się zapisać zdjęcia. Spróbuj ponownie za chwilę.", 503);
  }
  return NextResponse.json(saved, { status: 201 });
}
