import { fitInto, PHOTO_SIZES } from "@/lib/booking/photos.mjs";
import type { OfferPhoto } from "@/lib/booking/types";

export type PhotoFiles = { large: Blob; small: Blob };
/** Zdjęcie w edytorze. `files` ma tylko nowe, jeszcze niewysłane. */
export type DraftPhoto = OfferPhoto & { files?: PhotoFiles };

function draw(source: CanvasImageSource, from: { width: number; height: number }, side: number) {
  const { width, height } = fitInto(from.width, from.height, side), canvas = document.createElement("canvas"), pen = canvas.getContext("2d");
  canvas.width = width; canvas.height = height;
  if (!pen) throw new Error("Ta przeglądarka nie potrafi przygotować zdjęcia. Spróbuj w innej.");
  pen.fillStyle = "#ffffff"; pen.fillRect(0, 0, width, height);
  pen.imageSmoothingQuality = "high";
  pen.drawImage(source, 0, 0, width, height);
  return canvas;
}

/** JPG, który mieści się w limicie. Zdjęcie pełne szczegółów, np. las, dostaje trochę niższą jakość. */
async function pack(canvas: HTMLCanvasElement, { bytes, quality }: { bytes: number; quality: number }) {
  for (let step = quality; step > 0.3; step -= 0.12) {
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/jpeg", step));
    if (blob && blob.size <= bytes) return blob;
  }
  throw new Error("Tego zdjęcia nie udało się zmniejszyć. Wybierz inne.");
}

/** Zdjęcie zmniejsza przeglądarka, więc plik prosto z telefonu nie jest problemem. Przy okazji znika z niego zapisane miejsce i data wykonania. */
export async function preparePhoto(file: File): Promise<DraftPhoto> {
  const href = URL.createObjectURL(file), image = new Image();
  try {
    image.src = href;
    await image.decode();
    if (!image.naturalWidth || !image.naturalHeight) throw new Error("Brak wymiarów obrazka.");
    const large = draw(image, { width: image.naturalWidth, height: image.naturalHeight }, PHOTO_SIZES.large.side), small = draw(large, large, PHOTO_SIZES.small.side);
    return { id: crypto.randomUUID(), width: large.width, height: large.height, files: { large: await pack(large, PHOTO_SIZES.large), small: await pack(small, PHOTO_SIZES.small) } };
  } finally { URL.revokeObjectURL(href); }
}
