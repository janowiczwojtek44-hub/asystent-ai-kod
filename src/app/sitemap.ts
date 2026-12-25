import type { MetadataRoute } from "next";
import { appUrl } from "@/lib/app-url.mjs";
import { STORIES } from "@/lib/trades/stories.mjs";

const SITE_URL = appUrl();

export default function sitemap(): MetadataRoute.Sitemap {
  return [
    { url: `${SITE_URL}/`, changeFrequency: "weekly", priority: 1 },
    ...STORIES.map(story => ({ url: `${SITE_URL}/dla/${story.key}`, changeFrequency: "monthly" as const, priority: 0.8 })),
    ...["/bezpieczenstwo", "/regulamin", "/polityka-prywatnosci", "/umowa-powierzenia"].map(path => ({ url: `${SITE_URL}${path}`, changeFrequency: "yearly" as const, priority: 0.4 })),
  ];
}
