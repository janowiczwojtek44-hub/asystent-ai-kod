import type { MetadataRoute } from "next";
import { appUrl } from "@/lib/app-url.mjs";

const SITE_URL = appUrl();

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: "*", allow: ["/", "/regulamin", "/polityka-prywatnosci", "/umowa-powierzenia", "/bezpieczenstwo"], disallow: ["/api/", "/admin", "/oferta/", "/wizyta/", "/auth/", "/onboarding", "/workspace/"] }],
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
