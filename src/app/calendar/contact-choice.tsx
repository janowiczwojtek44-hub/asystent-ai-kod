"use client";

import { useEffect, useState } from "react";
import { Switch } from "@/app/ui";

/**
 * Adres i telefon na plakacie, karteczkach i grafikach. Domyślnie ukryte, bo mała firma często działa pod adresem domowym.
 * Wybór pamięta przeglądarka, osobno dla każdej firmy.
 */
export function useContactChoice(organizationId: string) {
  const key = `asystent-kontakt:${organizationId}`, [shown, setShown] = useState(false);
  useEffect(() => { try { setShown(localStorage.getItem(key) === "1"); } catch { setShown(false); } }, [key]);
  const change = (next: boolean) => { setShown(next); try { localStorage.setItem(key, next ? "1" : "0"); } catch { /* tryb prywatny: wybór działa do zamknięcia okna */ } };
  return [shown, change] as const;
}

/** Bez adresu i telefonu w profilu firmy nie ma czego pokazywać. */
export function ContactSwitch({ address, phone, shown, onChange }: { address: string; phone: string; shown: boolean; onChange: (shown: boolean) => void }) {
  const what = [address && "adres", phone && "telefon"].filter(Boolean).join(" i ");
  return what ? <Switch label={`Pokaż ${what}`} checked={shown} onChange={onChange} /> : null;
}
