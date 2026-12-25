/** Kilka prostych znaków na strony publiczne, żeby klient nie pobierał całego zestawu ikon aplikacji. */
const PATHS = {
  left: "M15 5l-7 7 7 7", right: "M9 5l7 7-7 7", check: "M5 12.5l4.5 4.5L19 7.5",
  pin: "M12 21s7-6.2 7-11.5A7 7 0 0 0 5 9.5C5 14.800 12 21 12 21zM12 12a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5z",
  phone: "M8 3.500H5.500a2 2 0 0 0-2 2.200c.6 7.700 7.100 14.200 14.800 14.800a2 2 0 0 0 2.200-2V16l-4.500-1.800-1.800 1.800c-2.500-1.200-5-3.700-6.200-6.200L9.800 8 8 3.500z",
  calendar: "M7 3v3.500M17 3v3.500M4 9.500h16M6 5h12a2 2 0 0 1 2 2v11.500a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z",
} as const;
export type GlyphName = keyof typeof PATHS;
export default function Glyph({ name, size = 18 }: { name: GlyphName; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.700" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d={PATHS[name]} /></svg>;
}
