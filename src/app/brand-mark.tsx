/** Kształty znaku. Z tych samych powstają ikony w `public/` (`npm run brand:generate`). */
export const MARK = { letter: "M12 3 21 21H16.9L15.3 17.4H8.7L7.1 21H3Z", window: "M12 8.2 14.6 14.2H9.4Z", lamp: "#ffd58c" };

/** Znak Asystenta AI: litera A jak dom, w którym po zamknięciu firmy świeci jedno okno. */
export default function BrandMark() {
  return <span className="brand-mark" aria-hidden="true"><svg viewBox="0 0 24 24" focusable="false"><path d={MARK.letter} fill="currentColor" /><path d={MARK.window} fill={MARK.lamp} /></svg></span>;
}
