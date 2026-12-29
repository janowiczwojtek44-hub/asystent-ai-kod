import { redirect } from "next/navigation";
import UpdatePasswordForm from "@/app/auth/update-password/form";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Nowe hasło" };

export default async function UpdatePasswordPage() { const supabase = await createClient(); if (!supabase) return redirect("/"); const { data: { user } } = await supabase.auth.getUser(); if (!user) return redirect("/"); return <UpdatePasswordForm />; }
