export type Platform = "facebook" | "instagram";
export const PLATFORMS: Array<{ id: Platform; name: string; on: string; color: string }> = [
  { id: "facebook", name: "Facebook", on: "na Facebooku", color: "#0866FF" },
  { id: "instagram", name: "Instagram", on: "na Instagramie", color: "#D62976" },
];
export const platformOf = (id: string) => PLATFORMS.find(platform => platform.id === id) || PLATFORMS[0];

function Glyph({ id, size }: { id: string; size: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
    {id === "instagram" ? <g fill="none" stroke="currentColor" strokeWidth="2"><rect x="4" y="4" width="16" height="16" rx="5" /><circle cx="12" cy="12" r="3.7" /><circle cx="16.4" cy="7.6" r=".9" fill="currentColor" stroke="none" /></g>
      : <path fill="currentColor" d="M13.7 21v-7.8h2.6l.5-3.2h-3.1V8c0-.9.4-1.6 1.8-1.6h1.4V3.7c-.3 0-1.3-.2-2.3-.2-2.6 0-4.2 1.5-4.2 4.2V10H7.6v3.2h2.8V21z" />}
  </svg>;
}

/** Kółko z logo platformy, w jej kolorze. */
export function PlatformIcon({ id, size = 40 }: { id: string; size?: number }) {
  return <span className="ws-avatar is-platform" style={{ ["--ch" as string]: platformOf(id).color, ...(size === 40 ? {} : { width: size, height: size }) }} aria-hidden="true"><Glyph id={id} size={Math.round(size * .52)} /></span>;
}
export { Glyph as PlatformGlyph };
