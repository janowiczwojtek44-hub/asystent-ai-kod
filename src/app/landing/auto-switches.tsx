"use client";

import { useState } from "react";
import { Switch } from "@/app/ui";

const CHANNELS = ["E-mail", "WhatsApp", "Messenger", "Instagram"];

/** Te same przełączniki co w ustawieniach skrzynki. Przełączenie od razu mówi, co się zmieni. */
export default function AutoSwitches() {
  const [on, setOn] = useState<Record<string, boolean>>({ WhatsApp: true });
  return <div className="as"><p>Automatyczne odpowiedzi</p>{CHANNELS.map(channel => <Switch key={channel} label={channel} description={on[channel] ? "Odpowiada od razu, a Ty widzisz to w skrzynce" : "Szkic czeka na Twoje kliknięcie"} checked={Boolean(on[channel])} onChange={value => setOn({ ...on, [channel]: value })} />)}</div>;
}
