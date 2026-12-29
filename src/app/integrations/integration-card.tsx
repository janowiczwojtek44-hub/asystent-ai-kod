import type { ReactNode } from "react";
import AppIcon from "@/app/app-icon";

export type Tone = "ok" | "off" | "wait" | "error";

/** Kolorowy status: zielony = połączono, szary = niepołączono, żółty = czekamy, czerwony = błąd. */
export function StatusPill({ tone, label }: { tone: Tone; label: string }) {
  return <span className={`int-status is-${tone}`}><span className="int-status-dot" aria-hidden="true" />{label}</span>;
}

/** Rozwijane „Co to jest i po co mi to?” / „Co kliknąć?” — szczegóły schowane, ekran zostaje prosty. */
export function More({ label, children, open }: { label: string; children: ReactNode; open?: boolean }) {
  return <details className="int-more" open={open}>
    <summary>{label}<AppIcon name="arrow-down-01" size={14} /></summary>
    <div className="int-more-body">{children}</div>
  </details>;
}

/** Lista kroków „co kliknąć”. */
export function Steps({ items, start }: { items: ReactNode[]; start?: number }) {
  return <ol className="int-steps" start={start}>{items.map((item, index) => <li key={index}>{item}</li>)}</ol>;
}

export type FlowItem = { title: ReactNode; text?: ReactNode; action?: ReactNode };

/**
 * Schemat kroków jak przy Gmailu: ponumerowane kafelki z tytułem, krótkim opisem
 * i (opcjonalnie) przyciskiem. Pionowo, bo karty integracji są wąskie.
 */
export function Flow({ steps, label }: { steps: FlowItem[]; label: string }) {
  return <ol className="int-flow is-list" aria-label={label}>{steps.map((step, index) => <li key={index} className="int-flow-step">
    <div className="int-flow-title"><span className="int-flow-num">{index + 1}</span><h4>{step.title}</h4></div>
    {step.text && <p>{step.text}</p>}
    {step.action}
  </li>)}</ol>;
}

/** Treść jednego konta: po co, co jest połączone, jeden główny przycisk i szczegóły na życzenie. Nazwę i stan pokazuje nagłówek części. */
export default function IntegrationDetails({ purpose, account, activity, problem, warning, note, actions, about, howTo, children }: {
  purpose: ReactNode; account?: string | null; activity?: string | null; problem?: ReactNode; warning?: ReactNode; note?: ReactNode; actions?: ReactNode; about?: ReactNode; howTo?: ReactNode; children?: ReactNode;
}) {
  return <div className="int-pane">
    <p className="int-purpose">{purpose}</p>
    {account && <p className="int-account">Połączone konto: <strong>{account}</strong></p>}
    {activity && <p className="int-activity">{activity}</p>}
    {problem && <div className="int-note is-error" role="alert">{problem}</div>}
    {warning && <div className="int-note is-wait" role="status">{warning}</div>}
    {note && <div className="int-note">{note}</div>}
    {actions && <div className="int-actions">{actions}</div>}
    {children}
    {(howTo || about) && <div className="int-more-row">
      {howTo && <More label="Co kliknąć?">{howTo}</More>}
      {about && <More label="Co to jest i po co mi to?">{about}</More>}
    </div>}
  </div>;
}
