import type { ReactNode } from "react";

/** Część ustawień: po lewej, o co chodzi, po prawej pola. Na telefonie jedno pod drugim. */
export default function Part({ id, title, lead, children }: { id: string; title: string; lead?: ReactNode; children: ReactNode }) {
  return <section id={id} className="ws-part is-setting" aria-labelledby={`${id}-title`}>
    <header className="ws-part-head"><h2 id={`${id}-title`}>{title}</h2>{lead && <p>{lead}</p>}</header>
    <div className="ws-part-main">{children}</div>
  </section>;
}
