"use client";

import { useRef, useState, type ChangeEvent } from "react";
import { api, errorText } from "@/app/calendar/api";
import { LOGO_SIDE, logoLayout } from "@/lib/company/logo.mjs";

function board(width: number, height: number) {
  const canvas = document.createElement("canvas"), pen = canvas.getContext("2d", { willReadFrequently: true });
  canvas.width = Math.max(1, Math.round(width)); canvas.height = Math.max(1, Math.round(height));
  if (!pen) throw new Error("Ta przeglądarka nie potrafi przygotować obrazka. Spróbuj w innej.");
  return { canvas, pen };
}

/** Obrazek zmniejsza przeglądarka, więc duże zdjęcie z telefonu nie jest problemem, a serwer dostaje mały plik JPG. */
async function prepare(file: File): Promise<Blob> {
  const href = URL.createObjectURL(file), image = new Image();
  try {
    image.src = href;
    await image.decode().catch(() => { throw new Error("Tego pliku nie da się otworzyć jako obrazka. Wybierz PNG, JPG albo WebP."); });
    const width = image.naturalWidth || LOGO_SIDE, height = image.naturalHeight || LOGO_SIDE, fit = Math.min(1, LOGO_SIDE * 2 / Math.max(width, height));
    const source = board(width * fit, height * fit);
    source.pen.drawImage(image, 0, 0, source.canvas.width, source.canvas.height);
    const layout = logoLayout(source.pen.getImageData(0, 0, source.canvas.width, source.canvas.height));
    if (!layout) throw new Error("Na tym obrazku nic nie widać. Wybierz inny plik.");
    const { box, background, square } = layout, margin = background ? Math.max(box.width, box.height) * 0.07 : 0, side = Math.max(box.width, box.height) * 1.24;
    const outer = square ? { width: side, height: side } : { width: box.width + margin * 2, height: box.height + margin * 2 }, scale = Math.min(1, LOGO_SIDE / Math.max(outer.width, outer.height));
    const { canvas, pen } = board(outer.width * scale, outer.height * scale);
    pen.fillStyle = background || "#ffffff"; pen.fillRect(0, 0, canvas.width, canvas.height);
    pen.imageSmoothingQuality = "high";
    pen.drawImage(source.canvas, box.x, box.y, box.width, box.height, (canvas.width - box.width * scale) / 2, (canvas.height - box.height * scale) / 2, box.width * scale, box.height * scale);
    return await new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("Nie udało się przygotować obrazka. Spróbuj z innym plikiem.")), "image/jpeg", 0.92));
  } finally { URL.revokeObjectURL(href); }
}

/** Logo zapisuje się od razu, niezależnie od reszty profilu. */
export default function LogoField({ initial, name }: { initial: string; name: string }) {
  const input = useRef<HTMLInputElement>(null), [url, setUrl] = useState(initial), [busy, setBusy] = useState(false), [error, setError] = useState(""), [done, setDone] = useState("");
  const run = async (task: () => Promise<{ logoUrl: string }>, success: string) => {
    setBusy(true); setError(""); setDone("");
    try { setUrl((await task()).logoUrl); setDone(success); } catch (caught) { setError(errorText(caught)); } finally { setBusy(false); }
  };
  const pick = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file) void run(async () => api("POST", "/api/company/logo", await prepare(file)), "Logo zapisane. Klienci już je widzą.");
  };
  return <div className="company-logo is-wide">
    <div className="company-logo-tile">
      {/* eslint-disable-next-line @next/next/no-img-element -- mały plik podawany przez aplikację, bez optymalizatora na Workers */}
      {url ? <img src={url} alt={`Logo firmy ${name}`} /> : <span aria-hidden="true">{name.replace(/[^\p{L}\p{N}]/gu, "").charAt(0).toUpperCase() || "A"}</span>}
    </div>
    <div>
      <strong>Logo</strong>
      {error ? <p className="is-error" role="alert">{error}</p> : <p role="status">{done || "Klient widzi je na stronie rezerwacji, przy swojej wizycie, na ofercie i na plakacie z kodem QR."}</p>}
      <div className="company-logo-actions">
        <button type="button" className="secondary-button" disabled={busy} onClick={() => input.current?.click()}>{busy ? "Zapisuję…" : url ? "Zmień logo" : "Dodaj logo"}</button>
        {url && !busy && <button type="button" className="text-button" onClick={() => void run(() => api("DELETE", "/api/company/logo"), "Logo usunięte.")}>Usuń logo</button>}
      </div>
    </div>
    <input ref={input} type="file" accept="image/*" hidden aria-label="Plik z logo" onChange={pick} />
  </div>;
}
