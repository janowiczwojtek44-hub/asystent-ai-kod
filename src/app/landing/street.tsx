import type { ReactNode } from "react";

/*
 * Ulica małych firm: osiem budynków na wspólnej linii chodnika (y = 150). Klasy: w — ściana, r — dach, t — drobne elementy,
 * g — szyba (świeci w godzinach pracy), l — okno, które u wybranej firmy świeci całą dobę.
 */
const SIGNS: Record<string, ReactNode> = {
  key: <><circle cx="8.500" cy="12" r="3.500" /><path d="M12 12h8.500M17.500 12v3M20.500 12v2.500" /></>,
  wrench: <path d="M19 6.500a4.600 4.600 0 0 1-6 5.400L7.500 17.500a2 2 0 0 1-2.900-2.900L10.200 9a4.600 4.600 0 0 1 5.400-6l-2.500 2.700.6 2.700 2.700.6z" />,
  scissors: <><circle cx="7" cy="7" r="2.400" /><circle cx="7" cy="17" r="2.400" /><path d="M9 8.400 19.500 17M9 15.600 19.500 7" /></>,
  leaf: <path d="M12 20.500c0-6 1-9 6.500-13.500.8 7-1 11-6.500 11.200C6.500 18 4.700 14 5.500 7c3 2.400 4.900 4.500 5.800 7" />,
  roller: <><path d="M4.500 5.500h12.500v4.500H4.500zM17 7.700h2.700v4.600h-7.500v2.500" /><path d="M11 14.800h2.400V20H11z" /></>,
  fork: <path d="M7.500 4v5.500a2.200 2.200 0 0 0 4.400 0V4M9.700 4v16M16.500 20V4c-2 1.200-2.700 3.500-2.700 7.500h2.700" />,
  dumbbell: <path d="M8 12h8M8 7.500v9M16 7.500v9M5 9.500v5M19 9.500v5" />,
  paw: <><ellipse cx="12" cy="15.500" rx="3.700" ry="3.100" /><circle cx="6.600" cy="11.400" r="1.500" /><circle cx="10" cy="7.800" r="1.500" /><circle cx="14" cy="7.800" r="1.500" /><circle cx="17.400" cy="11.400" r="1.500" /></>,
  comb: <path d="M4.500 6h15v5h-15zM6.500 11v7.500M9.200 11v7.500M12 11v7.500M14.800 11v7.500M17.500 11v7.500" />,
  lotus: <path d="M12 19.500c-4.700 0-8-2.600-9-7 2.500 0 4.700.8 6.300 2.400C8.600 11.500 9.700 8 12 5.500c2.300 2.500 3.400 6 2.700 9.400 1.600-1.600 3.800-2.400 6.300-2.400-1 4.400-4.300 7-9 7z" />,
  drop: <path d="M12 3.500c3.700 4.400 5.800 7.400 5.800 10.600a5.800 5.800 0 0 1-11.600 0c0-3.200 2.100-6.200 5.800-10.600z" />,
  spark: <path d="M11 4.500l1.900 6.100 6.100 1.900-6.100 1.900L11 20.500l-1.900-6.100L3 12.500l6.100-1.900zM18.500 3.500v4M16.500 5.500h4" />,
  bucket: <path d="M5.500 10h13l-1.700 10H7.200zM6 10a6 6 0 0 1 12 0" />,
  tree: <path d="M12 21v-8.500M12 15.500c-4.200 0-6.500-2.300-6.500-5.500S8.200 3.500 12 3.500s6.500 3.300 6.500 6.500-2.300 5.500-6.500 5.500z" />,
  camera: <><path d="M3.500 8h4L9 5.500h6L16.500 8h4v11h-17z" /><circle cx="12" cy="13.200" r="3.200" /></>,
  book: <path d="M12 7.200C9.800 5.700 7.200 5 3.500 5v13c3.700 0 6.300.7 8.500 2.200 2.200-1.500 4.800-2.200 8.500-2.200V5c-3.700 0-6.300.7-8.500 2.200zM12 7.200v13" />,
  learner: <path d="M4.500 4.500h15v15h-15zM10 8.500v7.200h4.700" />,
  cake: <path d="M4.500 20h15v-6.500a2 2 0 0 0-2-2h-11a2 2 0 0 0-2 2zM4.500 16c1.250 1 2.500 1 3.750 0s2.500-1 3.750 0 2.500 1 3.750 0 2.500-1 3.750 0M12 11.500V8M12 5.500V4" />,
  anchor: <><circle cx="12" cy="5.500" r="2" /><path d="M12 7.500V20.500M8.500 11h7M4.800 13.500c.4 4.200 3 7 7.200 7s6.800-2.800 7.200-7" /></>,
  page: <path d="M6.500 3.500h7.500l3.500 3.500v13.500h-11zM14 3.500V7h3.500M9.500 11.500h5M9.500 15h5" />,
};
const Sign = ({ name, x, y, size = 24 }: { name: string; x: number; y: number; size?: number }) => <svg className="st-sign" x={x} y={y} width={size} height={size} viewBox="0 0 24 24">{SIGNS[name]}</svg>;

/*
 * Branże spoza głównej ulicy stawiamy z czterech brył: pawilonu, domu, biurowca i garażu. Różni je szyld i to, co stoi przed wejściem.
 */
type Body = { sign: string; children?: ReactNode };
const Pavilion = ({ sign, children }: Body) => <>
  <path className="w" d="M16 150V84h110v66z" /><path className="r" d="M11 76h120v9H11z" /><path className="r" d="M48 76V48h46v28z" /><Sign name={sign} x={59} y={50} />
  <path className="l" d="M24 142v-32h32v32z" /><path className="g" d="M88 142v-32h30v32zM62 150v-40h20v40z" /><path className="t" d="M39.200 110h1.600v32h-1.600zM102.200 110h1.600v32h-1.600z" />
  <path className="t" d="M16 94h110v10a6.875 6.875 0 0 1-13.750 0 6.875 6.875 0 0 1-13.750 0 6.875 6.875 0 0 1-13.750 0 6.875 6.875 0 0 1-13.750 0 6.875 6.875 0 0 1-13.750 0 6.875 6.875 0 0 1-13.750 0 6.875 6.875 0 0 1-13.750 0 6.875 6.875 0 0 1-13.750 0z" />{children}
</>;
const Cottage = ({ sign, children }: Body) => <>
  <path className="r" d="M100 66V40h9v34z" /><path className="w" d="M30 150V84l47-37 47 37v66z" /><path className="r" d="m21 90 56-45 56 45v7L77 52 21 97z" />
  <path className="l" d="M66 89V69h22v20z" /><path className="t" d="M76.200 69h1.600v20h-1.600zM63 89h28v3H63z" /><path className="g" d="M40 130v-23h22v23zM70 150v-40h18v40z" /><path className="t" d="M50.200 107h1.600v23h-1.600zM37 130h28v3H37z" /><Sign name={sign} x={95} y={106} size={23} />{children}
</>;
const Office = ({ sign, children }: Body) => <>
  <path className="r" d="M84 34V22h11v12z" /><path className="w" d="M26 150V42h84v108z" /><path className="r" d="M21 34h94v9H21z" />
  <path className="g" d="M35 72V54h17v18zM59 72V54h17v18zM84 72V54h17v18zM35 104V86h17v18zM84 104V86h17v18zM35 143v-25h20v25zM63 150v-32h16v32z" /><path className="l" d="M59 104V86h17v18z" /><path className="t" d="M26 77.500h84v2.500H26zM26 109.500h84v3H26z" />
  <Sign name={sign} x={83} y={118} size={22} />{children}
</>;
const Garage = ({ sign, children }: Body) => <>
  <path className="w" d="M8 150V88h134v62z" /><path className="r" d="M4 78h142v11H4z" /><path className="r" d="M52 78V52h46v26z" /><Sign name={sign} x={63} y={53} />
  <path className="g" d="M17 150v-44h58v44z" /><path className="t" d="M17 99h58v7H17z" /><path className="g" d="M84 150v-38h18v38z" /><path className="l" d="M112 128v-20h21v20z" /><path className="t" d="M121.700 108h1.600v20h-1.600zM110 128h25v3h-25z" />{children}
</>;
const At = ({ x, y, children }: { x: number; y: number; children: ReactNode }) => <g transform={`translate(${x} ${y})`}>{children}</g>;
const Car = ({ x }: { x: number }) => <At x={x} y={119.200}><path className="t" d="M0 26v-5c0-4 2-5.600 6-6l5-7.500c1.500-2.300 3-3 5.500-3h12c2.500 0 4 .7 5.500 3l4.500 7.500c4 .4 6 2 6 6v5z" /><path className="g" d="m13 14.500 3.700-6h4.800v6zM23.500 14.500v-6h5l3.700 6z" /><circle className="r" cx="11" cy="26" r="4.800" /><circle className="r" cx="34" cy="26" r="4.800" /></At>;
const Van = ({ x }: { x: number }) => <At x={x} y={119.200}><path className="t" d="M0 26V2h27v24zM27 7h8.500l7 9.500V26H27z" /><path className="g" d="M30 10h4l4.500 6.500H30z" /><circle className="r" cx="9" cy="26" r="4.800" /><circle className="r" cx="33" cy="26" r="4.800" /></At>;
const Plant = ({ x }: { x: number }) => <At x={x} y={126}><path className="t" d="m0 24 1.500-10h11L14 24zM7 14C1 11 0 5 2 1c3 2 5 5 5 9 0-4 2-7 5-9 2 4 1 10-5 13z" /></At>;
const Fir = ({ x }: { x: number }) => <path className="t" transform={`translate(${x} 0)`} d="M0 142 12 98l12 44zM3 118l9-32 9 32zM10.500 141h3v9h-3z" />;

const HOUSES: Record<string, ReactNode> = {
  // Domek typu A pod lasem.
  noclegi: <>
    <path className="t" d="M2 141 15 96l13 45zM5 116 15 80l10 36zM13.500 141h3v9h-3zM128 141l11-38 11 38zM130.500 120l8.500-32 8.500 32zM137.500 141h3v9h-3z" />
    <path className="r" d="M103 88V60h10v48z" />
    <path className="w" d="M42 150 80 70l38 80z" /><path className="r" d="M30 150 80 46l50 104h-13L80 73l-37 77z" />
    <path className="l" d="M80 86 94.500 117h-29z" /><path className="t" d="M79 86h2v31h-2z" /><path className="g" d="M72 150v-23h16v23z" /><path className="t" d="M52 147h14v3H52zM94 147h14v3H94z" />
  </>,
  // Warsztat: jedna brama otwarta, w środku auto na podnośniku.
  mechanik: <>
    <path className="w" d="M8 150V88h134v62z" /><path className="r" d="M4 78h142v11H4z" /><path className="r" d="M52 78V52h46v26z" /><Sign name="wrench" x={63} y={53} />
    <path className="g" d="M18 150v-46h48v46z" /><path className="t" d="M18 98h48v7H18z" />
    <path className="t" d="M24 126c1-4 2-5 5-5l3-6c1-2 2-2.500 4-2.500h12c2 0 3 .5 4.500 2.500l4 6c3 .4 4 2 4 5v3H24zM40.500 129h3v21h-3z" />
    <path className="t" d="M78 150v-46h34v46z" /><path className="w" d="M80 109h30v1.500H80zM80 117h30v1.500H80zM80 125h30v1.500H80zM80 133h30v1.500H80zM80 141h30v1.500H80z" />
    <path className="l" d="M120 106h14v15h-14z" /><path className="t" d="M126.200 106h1.600v15h-1.600z" />
  </>,
  // Kamienica z markizą i słupkiem fryzjerskim.
  fryzjer: <>
    <path className="r" d="M100 58V36h9v30z" /><path className="w" d="M26 150V66l47-32 47 32v84z" /><path className="r" d="m20 68 53-36 53 36v5L73 38 20 73z" />
    <path className="l" d="M44 97V80a8 8 0 0 1 16 0v17z" /><path className="g" d="M86 97V80a8 8 0 0 1 16 0v17z" /><path className="t" d="M42 97h20v2.500H42zM84 97h20v2.500H84zM51.200 74h1.600v23h-1.600zM93.200 74h1.600v23h-1.600z" />
    <path className="g" d="M34 150v-28h44v28zM88 150v-28h22v28z" /><path className="t" d="M26 106h94l7 15H19z" /><path className="w" d="M42 106h13l-2 15H38zM69 106h13l1.500 15H68zM96 106h13l5 15H99z" />
    <path className="t" d="M126 128h8v18h-8zM128.500 124h3v4h-3z" /><path className="w" d="m126 134 8-4v3.500l-8 4zM126 141l8-4v3.500l-8 4z" /><path className="t" d="M4 82h16v2H4z" /><rect className="r" x="0" y="84" width="22" height="22" rx="11" /><Sign name="scissors" x={3} y={87} size={16} />
  </>,
  // Salon kosmetyczny pod mansardą, z kwiatami w oknach.
  kosmetyka: <>
    <path className="w" d="M20 150V74h108v76z" /><path className="r" d="M15 76 27 44h94l12 32z" /><path className="w" d="M62 70V52a12 12 0 0 1 24 0v18z" /><path className="l" d="M66.500 70V54a7.500 7.500 0 0 1 15 0v16z" />
    <path className="g" d="M30 101V84h16v17zM102 101V84h16v17z" /><path className="t" d="M27 101h22v3H27zM99 101h22v3H99z" /><path className="t" d="M29 101a3 3 0 0 1 6 0 3 3 0 0 1 6 0 3 3 0 0 1 6 0zM101 101a3 3 0 0 1 6 0 3 3 0 0 1 6 0 3 3 0 0 1 6 0z" />
    <path className="g" d="M30 150v-20a17 17 0 0 1 34 0v20zM84 150v-20a17 17 0 0 1 34 0v20z" /><path className="t" d="M46.200 113h1.600v37h-1.600zM100.200 113h1.600v37h-1.600z" /><Sign name="leaf" x={62} y={78} />
    <path className="t" d="M67 150l1.500-10h11l1.500 10zM74 140c-6-3-7-9-5-13 3 2 5 5 5 9 0-4 2-7 5-9 2 4 1 10-5 13z" />
  </>,
  // Dom w remoncie: rusztowanie, drabina, połowa ściany już pomalowana.
  remonty: <>
    <path className="w" d="M40 150V80l44-34 44 34v70z" /><path className="r" d="m33 83 51-40 51 40v6L84 50 33 89z" />
    <path className="p" d="M84 92h44v58H84z" /><path className="p" d="M84 92c4 0 4 9 8 9s4-7 9-7 4 5 8 5 5-7 9-7 6 4 10 3v-3z" />
    <path className="l" d="M76 82V68h16v14z" /><path className="t" d="M83.200 68h1.600v14h-1.600z" /><path className="g" d="M52 122v-20h20v20zM96 126v-20h20v20z" /><path className="t" d="M61.200 102h1.600v20h-1.600zM105.200 106h1.600v20h-1.600z" />
    <path className="t" d="M12 66h2.500v84H12zM34 66h2.500v84H34zM8 92h42v3H8zM8 120h42v3H8zM12 66h24.500v2H12z" /><path className="t" d="m13 95 22 25-1.500 1.500L11.500 96.500zM13 123l22 25-1.500 1.500-22-25z" />
    <path className="t" d="M98 150l10-34h2.500l-10 34zM112 150l10-34h2.500l-10 34zM107 121h13v2h-13zM105 128h13v2h-13zM103 135h13v2h-13zM101 142h13v2h-13z" /><path className="t" d="M20 82h10l-1.500 10h-7z" />
  </>,
  // Bistro z ogródkiem.
  gastronomia: <>
    <path className="r" d="M28 74V48h12v26zM26 45h16v4H26z" /><path className="w" d="M10 150V86h106v64z" /><path className="r" d="m4 88 16-24h86l16 24z" /><path className="r" d="M46 68V44h34v24z" /><Sign name="fork" x={51} y={44} />
    <path className="g" d="M18 142v-24h26v24zM50 142v-24h26v24z" /><path className="t" d="M30.200 118h1.600v24h-1.600zM62.200 118h1.600v24h-1.600z" /><path className="g" d="M86 150v-32h20v32z" /><path className="l" d="M88 95h16v11H88z" />
    <path className="t" d="M10 104h72v12a6 6 0 0 1-12 0 6 6 0 0 1-12 0 6 6 0 0 1-12 0 6 6 0 0 1-12 0 6 6 0 0 1-12 0 6 6 0 0 1-12 0z" />
    <path className="t" d="M133.500 104h2v46h-2zM116 112c3-7 10-10 18.500-10s15.500 3 18.500 10zM124 134h21v2.500h-21zM120 150v-13h2.500v6h6v7H126v-4.500h-3.500v4.500zM149 150v-13h-2.500v6h-6v7h2.500v-4.500h3.500v4.500z" />
  </>,
  // Studio treningowe: płaski dach i szklana ściana.
  trener: <>
    <path className="w" d="M12 150V76h126v74z" /><path className="r" d="M8 68h134v9H8z" /><path className="r" d="M48 68V42h54v26z" /><Sign name="dumbbell" x={62} y={42} size={26} />
    <path className="g" d="M20 142V88h70v54z" /><path className="t" d="M42.500 88h2v54h-2zM65.500 88h2v54h-2zM20 113h70v2H20z" />
    <path className="t" d="M27 142v-9h3v3h6v-3h3v9h-3v-3h-6v3zM72 142v-14h2.500v5h7v-5H84v14h-2.500v-6h-7v6z" />
    <path className="g" d="M98 150v-34h15v34z" /><path className="l" d="M119 108V88h13v20z" /><path className="t" d="M124.700 88h1.600v20h-1.600z" /><path className="t" d="M119 150v-11h2v6h10v-6h2v11z" />
  </>,
  // Salon dla psów z okrągłym dachem; pies czeka przed drzwiami.
  groomer: <>
    <path className="w" d="M18 150V94c0-30 20-46 45-46s45 16 45 46v56z" /><path className="r" d="M12 98C12 62 35 42 63 42s51 20 51 56h-6c0-30-20-47-45-47S18 68 18 98z" />
    <circle className="l" cx="63" cy="76" r="11" /><path className="t" d="M62.200 65h1.600v22h-1.600zM52 75.200h22v1.600H52z" /><path className="g" d="M28 142v-26h26v26z" /><path className="t" d="M40.200 116h1.600v26h-1.600z" />
    <path className="g" d="M68 150v-22a13 13 0 0 1 26 0v22z" /><path className="t" d="M24 142h34v3H24z" /><Sign name="paw" x={29} y={89} size={22} />
    <path className="t" d="M121 150c-2-9 0-17 5-22-1-3-1.500-6-1-9l4 3c1.500-.8 3-.9 4.500-.5l3.500-3.500 1 6 7 4c.5 3-1 4.500-4 4.500h-3c0 4 1 9 1 17.500h-3.500v-9l-3 9zM121 150c-5 0-7-3-7-7 1.500 2 4 3 7 3z" />
  </>,
  barber: <Pavilion sign="comb"><path className="t" d="M136 124h8v22h-8zM138.500 119h3v5h-3z" /><path className="w" d="m136 131 8-4v4l-8 4zM136 139l8-4v4l-8 4z" /></Pavilion>,
  masaz: <Cottage sign="lotus"><Plant x={6} /><Plant x={134} /></Cottage>,
  detailing: <Garage sign="spark"><Car x={24} /></Garage>,
  instalator: <Garage sign="drop"><Van x={25} /></Garage>,
  sprzatanie: <Cottage sign="bucket"><path className="t" d="M131 132h17l-2.200 18h-12.600zM12 92h2.500v44H12zM7 135h12.500l3 15H4z" /></Cottage>,
  ogrody: <Cottage sign="tree"><Fir x={0} /><path className="t" d="M131 150c-6-1-8-7-5-11-1-6 5-9 9-6 3-6 12-5 12 2 6 1 7 9 3 13-1 1-2 2-4 2z" /></Cottage>,
  fotograf: <Pavilion sign="camera"><path className="t" d="M135 112h15v10h-15zM131.500 114.500h3.500v5h-3.500zM141.300 122h2.400v9l6.300 19h-2.500l-5-15-5 15H135l6.300-19z" /></Pavilion>,
  korepetycje: <Cottage sign="book"><Fir x={128} /></Cottage>,
  "nauka-jazdy": <Office sign="learner"><Car x={106} /><path className="r" d="M124 112h11v11h-11z" /><path className="g" d="M127.500 114.500h1.800v4.700h3.200v1.600h-5z" /></Office>,
  catering: <Pavilion sign="cake"><path className="t" d="M132 138h21v2.500h-21zM141 140h3.500v10H141zM135 138v-8h15v8zM137.500 130v-7h10v7zM140 123v-6h5v6z" /></Pavilion>,
  tatuaz: <Pavilion sign="anchor"><path className="t" d="M139.500 96h2.500v54h-2.500zM134 97l3.500-9h6.500l3.500 9z" /></Pavilion>,
  biuro: <Office sign="page"><Fir x={120} /></Office>,
  // Firma spoza listy: zamiast ikony na szyldzie jest pierwsza litera nazwy.
  inna: <Pavilion sign=""><Plant x={134} /></Pavilion>,
};

/** Budynek jednej firmy. Światło w oknach ustawiają zmienne `--day-lamp` i `--night-lamp` z rodzica. */
export const Shop = ({ trade, letter }: { trade: string; letter?: string }) => <svg className="st-house" viewBox="0 0 154 150" aria-hidden="true" focusable="false">{HOUSES[trade] || HOUSES.inna}{letter && <text className="st-letter" x="71" y="70" textAnchor="middle">{letter}</text>}</svg>;

/** Dalszy plan: wzgórza, bloki i drzewa za ulicą. */
export const Skyline = () => <svg className="st-far" viewBox="0 0 1440 120" preserveAspectRatio="xMidYMax slice" aria-hidden="true" focusable="false"><path d="M0 120V88c60-22 118-30 190-22 40 4 66 12 96 12h20V46h14v-8h26v8h14v32h24V58l22-16 22 16v20c70 2 104-18 168-26 70-8 132 4 190 18V38h10V26l7-16 7 16v12h10v36c46 6 84 4 128-2V48h40v-8h34v32c60-10 98-30 168-32 92-2 170 26 250 44v36z" /></svg>;
