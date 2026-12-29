import { NextResponse } from "next/server";
import { LOGO_BUCKET, logoFile } from "@/lib/company/logo.mjs";
import { createServiceClient } from "@/lib/supabase/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const missing = () => new NextResponse(null, { status: 404, headers: { "Cache-Control": "public, max-age=60" } });

/** Logo widać na stronach bez logowania, a pliki firm są prywatne. Podajemy więc tylko plik, który firma ma teraz ustawiony jako logo. */
export async function GET(_request: Request, { params }: { params: Promise<{ file: string }> }) {
  const wanted = logoFile((await params).file), service = createServiceClient();
  if (!wanted || !service) return missing();
  const { data: profile } = await service.from("business_profiles").select("logo_path").like("logo_path", `%/${wanted.name}`).limit(1).maybeSingle<{ logo_path: string }>();
  if (!profile) return missing();
  const { data: image } = await service.storage.from(LOGO_BUCKET).download(profile.logo_path);
  if (!image) return missing();
  return new NextResponse(await image.arrayBuffer(), { headers: { "Content-Type": wanted.type, "Cache-Control": "public, max-age=31536000, immutable", "X-Content-Type-Options": "nosniff" } });
}
