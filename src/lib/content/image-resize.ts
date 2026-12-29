/** Zmniejsza zdjęcie w przeglądarce przed wysłaniem do AI (dłuższy bok ≤ 1280 px, JPEG). */
export type AiPhoto = { mimeType: "image/jpeg"; data: string };

const MAX_BASE64 = 2_700_000;

async function draw(blob: Blob, maxSide: number) {
  const bitmap = await createImageBitmap(blob);
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Przeglądarka nie potrafi przygotować zdjęcia.");
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas;
}

const SIZES: ReadonlyArray<readonly [side: number, quality: number]> = [[1280, 0.82], [1024, 0.7], [800, 0.6]];
export async function resizeForAi(blob: Blob, sizes = SIZES): Promise<AiPhoto> {
  for (const [side, quality] of sizes) {
    const data = (await draw(blob, side)).toDataURL("image/jpeg", quality).split(",")[1] || "";
    if (data && data.length <= MAX_BASE64) return { mimeType: "image/jpeg", data };
  }
  throw new Error("Zdjęcie jest za duże. Wybierz mniejsze.");
}
