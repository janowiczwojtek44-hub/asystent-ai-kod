"use client";

import { createContext, useContext, useMemo, useState, type ReactNode } from "react";

const Choice = createContext<{ trade: string; setTrade: (key: string) => void }>({ trade: "fryzjer", setTrade: () => undefined });
/** Branża wybrana na ulicy. Ta sama firma czeka potem w rezerwacji na próbę. */
export const useTrade = () => useContext(Choice);

export default function TradeChoice({ initial, children }: { initial: string; children: ReactNode }) {
  const [trade, setTrade] = useState(initial), value = useMemo(() => ({ trade, setTrade }), [trade]);
  return <Choice.Provider value={value}>{children}</Choice.Provider>;
}
