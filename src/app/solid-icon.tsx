import { solidIcons } from "@/app/iconsax-solid.generated.mjs";

/** Wypełniona ikona menu. Rysuje ją serwer, dlatego nie używaj jej w komponentach przeglądarki: dodałaby cały zestaw do pobrania. */
export default function SolidIcon({ name, size = 20 }: { name: string; size?: number }) {
  // Każda ikona zestawu przycina się do całego pola, więc zamiast nadawać unikalne id wystarczy to przycięcie usunąć.
  const markup = (solidIcons[name] || solidIcons.category)
    .replace(/<defs>[\s\S]*?<\/defs>/g, "").replace(/\sclip-path="[^"]*"/g, "")
    .replace(/\swidth="[^"]*"/, ` width="${size}"`).replace(/\sheight="[^"]*"/, ` height="${size}"`);
  return <span className="app-icon" style={{ width: size, height: size }} aria-hidden="true" dangerouslySetInnerHTML={{ __html: markup }} />;
}
