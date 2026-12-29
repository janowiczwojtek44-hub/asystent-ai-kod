/** Kształty znaku w polu 400 × 400. Z tych samych powstają ikony w `public/` (`npm run brand:generate`). */
export const MARK = {
  size: 400,
  /** Jasne pasy markizy oraz ściana z dwojgiem oczu. Oczy i szczelina pod markizą są przezroczyste. */
  front: "M54 46H108V162A46 46 0 0 1 16 162V84A38 38 0 0 1 54 46ZM200 46H292V162A46 46 0 0 1 200 162ZM58 214.8A53 53 0 0 0 108 188.3A53 53 0 0 0 200 188.3A53 53 0 0 0 292 188.3A53 53 0 0 0 342 214.8V312A44 44 0 0 1 298 356H102A44 44 0 0 1 58 312ZM140 232A28 28 0 0 0 112 260V288A28 28 0 0 0 168 288V260A28 28 0 0 0 140 232ZM260 232A28 28 0 0 0 232 260V288A28 28 0 0 0 288 288V260A28 28 0 0 0 260 232Z",
  stripes: "M108 46H200V162A46 46 0 0 1 108 162ZM292 46H346A38 38 0 0 1 384 84V162A46 46 0 0 1 292 162Z",
  blue: "#3a6491",
  mist: "#b3c5d7",
};

/** Znak OgarniAI: mała firma pod markizą, która patrzy dwojgiem oczu, bo pilnuje jej asystent. */
export default function BrandMark() {
  return <span className="brand-mark" aria-hidden="true"><svg viewBox={`0 0 ${MARK.size} ${MARK.size}`} focusable="false"><path d={MARK.front} fill="currentColor" fillRule="evenodd" /><path d={MARK.stripes} fill={MARK.mist} /></svg></span>;
}
