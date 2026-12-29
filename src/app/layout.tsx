import type { Metadata, Viewport } from "next";
import { appUrl } from "@/lib/app-url.mjs";
import { Onest } from "next/font/google";
import "./globals.css";
import "./theme.css";
import "./ui/workspace.css";
import "./inbox.css";
import "./ui/ui.css";
import "./ui/look.css";
import "./ui/system.css";
import "./ui/admin.css";
import "./ui/integrations.css";
import "./ui/today.css";
import "./ui/waiting.css";
import "./ui/help.css";
import "./ui/calendar.css";
import "./ui/public.css";
import "./ui/day.css";
import "./ui/stats.css";
import "./ui/directory.css";
import "./ui/pricing.css";
import "./ui/social.css";
import "./ui/pages.css";
import "./ui/shell.css";
import "./ui/motion.css";
import "./ui/night.css";
import { ToastProvider } from "@/app/ui";
import AlertReveal from "@/app/ui/alert-reveal";
import { TRIAL_DAYS } from "@/lib/ai/allowance-view.mjs";
import { BRAND, BRAND_FULL } from "@/lib/brand.mjs";

const onest = Onest({ subsets: ["latin", "latin-ext"], variable: "--font-onest", display: "swap" });

const SITE_URL = appUrl();
const TITLE = BRAND_FULL;
const DESCRIPTION = `OgarniAI to asystent AI dla małych firm. Odpowiada na wiadomości, przyjmuje rezerwacje online, przypomina klientom o wizytach, liczy wyceny i przygotowuje posty. ${TRIAL_DAYS} dni za darmo, bez karty.`;
/** Obrazek podglądu linku. Powstaje ze strony głównej: npm run brand:generate. */
const COVER = [{ url: "/og.jpg", width: 1200, height: 630, alt: "Twoja firma odpisuje klientom, nawet gdy Ty pracujesz." }];
export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: { default: TITLE, template: `%s – ${BRAND}` },
  description: DESCRIPTION,
  applicationName: BRAND,
  alternates: { canonical: "./" },
  manifest: "/manifest.webmanifest",
  icons: { icon: [{ url: "/favicon.ico?v=2", sizes: "48x48" }, { url: "/icon.svg?v=2", type: "image/svg+xml", sizes: "any" }], apple: "/apple-touch-icon.png?v=2" },
  appleWebApp: { capable: true, title: BRAND, statusBarStyle: "default" },
  formatDetection: { telephone: false },
  openGraph: { type: "website", locale: "pl_PL", url: "/", siteName: BRAND, title: TITLE, description: DESCRIPTION, images: COVER },
  twitter: { card: "summary_large_image", title: TITLE, description: DESCRIPTION, images: COVER },
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: [{ media: "(prefers-color-scheme: dark)", color: "#18141a" }, { media: "(prefers-color-scheme: light)", color: "#f3f1f5" }] };

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="pl" data-theme="dark" className={onest.variable} suppressHydrationWarning><head><script dangerouslySetInnerHTML={{ __html: `try{if(localStorage.getItem("asystent-ai-theme")==="light"){document.documentElement.dataset.theme="light";document.documentElement.style.colorScheme="light"}else if(/^\\/(r|wizyta|oferta)\\//.test(location.pathname)&&!localStorage.getItem("asystent-ai-theme")&&matchMedia("(prefers-color-scheme: light)").matches){document.documentElement.dataset.theme="light";document.documentElement.style.colorScheme="light"}}catch{}window.addEventListener("error",function(e){var m=String(e&&e.message||"");if(/ChunkLoadError|Loading chunk|Loading CSS chunk/.test(m)){try{if(sessionStorage.getItem("asystent-reload")!==location.pathname){sessionStorage.setItem("asystent-reload",location.pathname);location.reload()}}catch{}}});` }} /></head><body><ToastProvider>{children}</ToastProvider><AlertReveal /></body></html>;
}
