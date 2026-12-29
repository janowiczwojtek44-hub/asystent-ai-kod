import { PDFDocument, PDFString, rgb } from "pdf-lib";
import { qrPath } from "../ui/qr.mjs";
import { tidy } from "../ui/typo.mjs";
import { formatPln } from "./engine.mjs";
import { trueType } from "./truetype.mjs";
import { BRAND, BRAND_FULL } from "../brand.mjs";

const hex = value => rgb(...[1, 3, 5].map(at => parseInt(value.slice(at, at + 2), 16) / 255));
const ACCENT = hex("#2f6fe0"), INK = hex("#111113"), MUTED = hex("#63636b"), LINE = hex("#e0e0e4");
const PAGE = [595.28, 841.89], MARGIN = 48, WIDTH = PAGE[0] - MARGIN * 2, RIGHT = MARGIN + WIDTH;

/** Łamie tekst na wiersze. Twardej spacji nie dzieli, więc „z” i „w” idą do następnego wiersza razem ze swoim słowem. */
export function wrap(text, font, size, width) {
  const lines = [];
  for (const paragraph of String(text || "").split(/\n/)) {
    let current = "";
    for (const word of tidy(paragraph).split(/[^\S\u00a0]+/).filter(Boolean)) {
      const next = current ? `${current} ${word}` : word;
      if (font.widthOfTextAtSize(next, size) > width && current) { lines.push(current); current = word; }
      else current = next;
    }
    lines.push(current);
  }
  return lines;
}

/** Nagłówek w dwóch równych wierszach zamiast jednego słowa zwisającego pod spodem. */
function balanced(text, font, size, width) {
  const count = wrap(text, font, size, width).length;
  let narrow = width;
  while (count > 1 && narrow > width / 2 && wrap(text, font, size, narrow - 10).length === count) narrow -= 10;
  return narrow;
}

const longDate = value => new Intl.DateTimeFormat("pl-PL", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Warsaw" }).format(new Date(value));

/**
 * Oferta do druku (A4), ta sama treść co na stronie oferty. `fonts` to pliki TTF z polskimi literami.
 * quote: { number, service_name, customer_name, lines[{label,amountGr}], net_gr, vat_gr, gross_gr, vat_bp, range_min_gross_gr, valid_until, sent_at, created_at, manual_price, notes }
 * company: { name, address, phone, email, taxId, bankAccount }
 * link: adres strony oferty; podany tylko, gdy klient może ją jeszcze przyjąć.
 */
export async function buildQuotePdf({ quote, company, settings = {}, fonts, logo, link = "" }) {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(trueType);
  pdf.setTitle(`Oferta ${quote.number}`);
  pdf.setAuthor(company.name || BRAND);
  pdf.setCreator(BRAND);
  pdf.setLanguage("pl");
  const regular = await pdf.embedFont(fonts.regular, { subset: true, customName: "NotoSans" });
  const bold = await pdf.embedFont(fonts.bold, { subset: true, customName: "NotoSans-Bold" });
  let page = pdf.addPage(PAGE), y = PAGE[1] - MARGIN;
  // Znaki spoza fontu (np. emotikony) wydrukowałyby się jako puste ramki.
  const known = new Set(regular.getCharacterSet()), clean = value => [...String(value ?? "").normalize("NFC").replace(/\t/g, " ")].filter(char => char === "\n" || known.has(char.codePointAt(0))).join("").trim();
  const text = (value, x, size = 10, font = regular, color = INK) => page.drawText(clean(value), { x, y, size, font, color });
  const right = (value, x, size = 10, font = regular, color = INK) => text(value, x - font.widthOfTextAtSize(clean(value), size), size, font, color);
  const rule = () => page.drawLine({ start: { x: MARGIN, y }, end: { x: RIGHT, y }, thickness: 0.8, color: LINE });
  const block = (value, { x = MARGIN, width = WIDTH, size = 10, font = regular, color = INK, step = size * 1.4 } = {}) => {
    for (const row of wrap(clean(value), font, size, width)) { room(step); text(row, x, size, font, color); y -= step; }
  };
  /** Długa oferta przechodzi na następną stronę, zamiast się uciąć. */
  const room = needed => { if (y - needed < 60) { page = pdf.addPage(PAGE); y = PAGE[1] - MARGIN; } };

  // Kto wystawia ofertę
  let from = MARGIN;
  if (logo?.bytes) {
    try {
      const image = logo.type === "png" ? await pdf.embedPng(logo.bytes) : await pdf.embedJpg(logo.bytes);
      const scale = Math.min(120 / image.width, 44 / image.height, 1);
      page.drawImage(image, { x: MARGIN, y: y - image.height * scale + 12, width: image.width * scale, height: image.height * scale });
      from = MARGIN + image.width * scale + 14;
    } catch { /* nieczytelne logo: nagłówek bez niego */ }
  }
  const top = y;
  right(`Oferta ${quote.number}`, RIGHT, 10, bold);
  y -= 14;
  right(longDate(quote.sent_at || quote.created_at), RIGHT, 9, regular, MUTED);
  y = top;
  const names = WIDTH - (from - MARGIN) - 170;
  block(company.name || "", { x: from, width: names, size: 15, font: bold, step: 19 });
  block([company.address, [company.phone, company.email].filter(Boolean).join(", "), company.taxId && `NIP ${company.taxId}`].filter(Boolean).join("\n"), { x: from, width: names, size: 9, color: MUTED, step: 13 });
  y = Math.min(y, top - 40) - 4;
  rule();
  y -= 40;

  // Za co i ile
  block(quote.service_name || "Oferta", { size: 23, font: bold, step: 29, width: balanced(clean(quote.service_name), bold, 23, WIDTH) });
  y += 5;
  if (quote.customer_name) block(`dla: ${quote.customer_name}`, { size: 11, color: MUTED });
  y -= 24;
  const range = quote.range_min_gross_gr != null && quote.range_min_gross_gr !== quote.gross_gr;
  const price = range ? `${formatPln(quote.range_min_gross_gr)} – ${formatPln(quote.gross_gr)}` : formatPln(quote.gross_gr ?? 0);
  text(price, MARGIN, 27, bold, ACCENT);
  text(range ? "brutto" : "do zapłaty, brutto", MARGIN + bold.widthOfTextAtSize(price, 27) + 9, 11, regular, MUTED);
  y -= 19;
  if (range) block("Dokładną kwotę podamy po oględzinach.", { size: 10, color: MUTED });
  if (quote.valid_until) block(`Oferta ważna do ${longDate(quote.valid_until)}`, { size: 10, color: MUTED });
  y -= 22;

  // Z czego wynika cena
  for (const line of quote.lines || []) {
    room(wrap(clean(line.label), regular, 10, WIDTH - 120).length * 14 + 14);
    right(formatPln(line.amountGr), RIGHT, 10);
    block(line.label, { width: WIDTH - 120, step: 14 });
    y += 4; rule(); y -= 18;
  }
  const vat = quote.vat_bp == null ? "VAT" : `VAT ${String(quote.vat_bp / 100).replace(".", ",")}%`;
  for (const [label, value] of [["Razem netto", quote.net_gr], [vat, quote.vat_gr]]) { room(16); text(label, MARGIN, 10, regular, MUTED); right(formatPln(value ?? 0), RIGHT, 10, regular, MUTED); y -= 16; }
  if (!range) { room(16); text("Razem brutto", MARGIN, 10, bold); right(formatPln(quote.gross_gr ?? 0), RIGHT, 10, bold); y -= 16; }
  y -= 18;

  // Warunki
  const terms = [
    quote.manual_price && ["Cena", "ustalona indywidualnie"], settings.paymentTerms && ["Płatność", settings.paymentTerms], company.bankAccount && ["Numer konta", company.bankAccount],
    [quote.notes, settings.offerNotes].some(Boolean) && ["Uwagi", [quote.notes, settings.offerNotes].filter(Boolean).join("\n")],
  ].filter(Boolean);
  for (const [label, value] of terms) { room(14); text(label, MARGIN, 10, regular, MUTED); block(value, { x: MARGIN + 90, width: WIDTH - 90, step: 14 }); y -= 4; }

  // Przyjęcie oferty z wydruku: kod prowadzi na tę samą stronę co link z wiadomości
  if (link) {
    const side = 84, { size, path } = qrPath(link), quiet = 4 * side / size, words = MARGIN + side + 10;
    room(side + 14);
    y -= 6;
    const bottom = y - side;
    page.drawSvgPath(path, { x: MARGIN - quiet, y, scale: side / size, color: INK });
    y -= 30;
    text("Przyjmij ofertę przez internet", words, 12, bold);
    y -= 18;
    block("Zeskanuj kod telefonem albo kliknij go w tym pliku. Na stronie oferty możesz ją przyjąć lub zadać pytanie.", { x: words, width: RIGHT - words, color: MUTED, step: 14 });
    page.node.addAnnot(pdf.context.register(pdf.context.obj({ Type: "Annot", Subtype: "Link", Rect: [MARGIN, bottom, RIGHT, bottom + side], Border: [0, 0, 0], A: { Type: "Action", S: "URI", URI: PDFString.of(link) } })));
  }

  const sheets = pdf.getPages();
  sheets.forEach((sheet, index) => {
    const small = { y: 32, size: 8, font: regular, color: MUTED }, label = clean(`Oferta ${quote.number}, strona ${index + 1} z ${sheets.length}`);
    sheet.drawText(`Oferta przygotowana w ${BRAND_FULL}`, { x: MARGIN, ...small });
    if (sheets.length > 1) sheet.drawText(label, { x: RIGHT - regular.widthOfTextAtSize(label, 8), ...small });
  });
  return pdf.save();
}
