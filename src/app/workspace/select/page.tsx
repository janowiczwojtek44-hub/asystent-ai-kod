import { redirect } from "next/navigation";
import OrganizationSelectionRequired from "@/app/organization-selection-required";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Wybór firmy" };

export default async function SelectWorkspacePage() {
  const supabase = await createClient();
  if (!supabase) return redirect("/");
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return redirect("/");
  return <OrganizationSelectionRequired />;
}
