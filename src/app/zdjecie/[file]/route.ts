import { NextResponse } from "next/server";
import { photoFile, photoPath } from "@/lib/booking/photos.mjs";
import { LOGO_BUCKET } from "@/lib/company/logo.mjs";
import { createServiceClient } from "@/lib/supabase/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const missing = () => new NextResponse(null, { status: 404, headers: { "Cache-Control": "public, max-age=60" } });

/** Zdjęcia oferty widać na stronie rezerwacji bez logowania, a pliki firm są prywatne. Podajemy więc tylko zdjęcie, które firma ma teraz w ofercie. */
export async function GET(_request: Request, { params }: { params: Promise<{ file: string }> }) {
  const wanted = photoFile((await params).file), service = createServiceClient();
  if (!wanted || !service) return missing();
  const { data: photo } = await service.from("booking_photos").select("organization_id").eq("id", wanted.id).maybeSingle<{ organization_id: string }>();
  if (!photo) return missing();
  const { data: image } = await service.storage.from(LOGO_BUCKET).download(photoPath(photo.organization_id, wanted.id, wanted.small));
  if (!image) return missing();
  return new NextResponse(await image.arrayBuffer(), { headers: { "Content-Type": "image/jpeg", "Cache-Control": "public, max-age=31536000, immutable", "X-Content-Type-Options": "nosniff" } });
}
