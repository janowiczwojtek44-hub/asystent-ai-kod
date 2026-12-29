import { useId } from "react";
import { iconsaxIcons } from "@/app/iconsax-icons.generated.mjs";

export default function AppIcon({
  name,
  size = 20,
  className = "",
}: {
  name: string;
  size?: number;
  className?: string;
}) {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, "-");
  const source = iconsaxIcons[name] || iconsaxIcons["info-circle"];
  const markup = source
    .replace(/id="([^"]+)"/g, (_match, value: string) => `id="${id}-${value}"`)
    .replace(/url\(#([^)]*)\)/g, (_match, value: string) => `url(#${id}-${value})`)
    .replace(/\swidth="[^"]*"/, ` width="${size}"`)
    .replace(/\sheight="[^"]*"/, ` height="${size}"`);

  return <span className={`app-icon ${className}`.trim()} style={{ width: `${size}px`, height: `${size}px`, color: "currentColor" }} aria-hidden="true" dangerouslySetInnerHTML={{ __html: markup }} />;
}
