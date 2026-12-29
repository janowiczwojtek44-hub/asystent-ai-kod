"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";

/** "Więcej" sheet in the phone tab bar: closes after navigation, outside tap or Escape. */
export default function TabbarMore({ active, icon, menu }: { active: boolean; icon: React.ReactNode; menu: React.ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  const pathname = usePathname();
  useEffect(() => { if (ref.current) ref.current.open = false; }, [pathname]);
  useEffect(() => {
    const close = (event: Event) => {
      const node = ref.current;
      if (!node?.open) return;
      if (event instanceof KeyboardEvent ? event.key === "Escape" : !node.contains(event.target as Node)) node.open = false;
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => { document.removeEventListener("pointerdown", close); document.removeEventListener("keydown", close); };
  }, []);
  return <details ref={ref} className="tabbar-more">
    <summary data-tour="more" className={`tabbar-item hue-gray ${active ? "active" : ""}`}><span className="tab-disc">{icon}</span><span>Więcej</span></summary>
    {menu}
  </details>;
}
