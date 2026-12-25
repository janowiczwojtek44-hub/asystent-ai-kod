import { qrPath } from "@/lib/ui/qr.mjs";

/** Kod QR jako obraz wektorowy: ostry na ekranie i na wydruku w każdym rozmiarze. Biały margines jest częścią kodu. */
export default function QrCode({ text, label, className }: { text: string; label: string; className?: string }) {
  const { size, path } = qrPath(text);
  return <svg className={className} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label} shapeRendering="crispEdges"><rect width={size} height={size} fill="#fff" /><path d={path} fill="#0b0b0c" /></svg>;
}
