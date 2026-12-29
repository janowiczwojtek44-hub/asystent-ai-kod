import { notFound, redirect } from "next/navigation";

/** Adres jednej oferty, np. z planu dnia. Oferta otwiera się obok listy, w Cenniku. */
export default async function QuotePage({ params }: { params: Promise<{ quoteId: string }> }) {
  const { quoteId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(quoteId)) notFound();
  redirect(`/quotes?oferta=${quoteId}`);
}
