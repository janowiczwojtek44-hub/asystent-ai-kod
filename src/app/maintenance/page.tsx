import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import NightScreen from "@/app/landing/night-screen";
import { getSession, isPaused } from "@/lib/supabase/session";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Przerwa techniczna", robots: { index: false } };

export default async function MaintenancePage() {
  const { user } = await getSession();
  if (user && !await isPaused()) redirect("/");
  return <NightScreen title="Wracamy za chwilę" text="Trwa przerwa techniczna. Twoje dane są bezpieczne, a zaplanowane wiadomości wyjdą zaraz po niej.">
    <a className="site-go" href="/maintenance">Sprawdź ponownie</a>
    {user ? <form action="/auth/signout" method="post"><button type="submit" className="site-plain">Wyloguj się</button></form> : <Link href="/#logowanie">Zaloguj się</Link>}
  </NightScreen>;
}
