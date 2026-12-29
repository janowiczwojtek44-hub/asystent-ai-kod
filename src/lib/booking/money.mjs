import { formatPln } from "../quotes/engine.mjs";

/** Kwota w groszach do pokazania klientowi: pełne złote bez końcówki ",00". */
export const money = gr => formatPln(gr).replace(",00 zł", " zł");
