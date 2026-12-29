/**
 * Deterministic quote engine. All amounts are integer grosze, VAT is in basis
 * points (2300 = 23%). The AI never computes prices: it only extracts a service
 * id and parameters, and everything below decides the amount.
 *
 * Order of calculation (rounded half-up to a grosz after every percentage step):
 *   1. base price × quantity (× times, e.g. persons × nights), plus the same for every
 *      other group with its own price (e.g. children)
 *   2. multipliers (percentage of the base amount, e.g. express +30%)
 *   3. per-unit surcharges over a threshold (e.g. km above 20)
 *   4. fixed surcharges
 *   5. percentage discount (of the running subtotal)
 *   6. minimum order amount
 *   7. VAT
 */
import { pluralPl } from "../plural-pl.mjs";

export const QUOTE_UNITS = ["szt", "m2", "mb", "godz", "km", "kg", "dzien", "projekt", "usluga", "osoba", "doba", "osobodoba"];
export const VAT_RATES_BP = [0, 500, 800, 2300];
export const MODIFIER_TYPES = ["multiplier", "surcharge", "per_unit_over", "discount"];
export const PARAM_TYPES = ["number", "text", "choice", "boolean"];
const UNIT_LABELS = { szt: "szt.", m2: "m²", mb: "mb", godz: "godz.", km: "km", kg: "kg", dzien: "dni", projekt: "", usluga: "" };
const PERSONS = ["osoba", "osoby", "osób"], NIGHTS = ["doba", "doby", "dób"];
/** Osób i dób nie da się dzielić, więc odmieniamy je i pilnujemy pełnych liczb. */
const COUNTED = { osoba: PERSONS, osobodoba: PERSONS, doba: NIGHTS };
const amountWithUnit = (value, unit) => COUNTED[unit] ? `${formatNumberPl(value)} ${pluralPl(value, COUNTED[unit])}` : `${formatNumberPl(value)}${UNIT_LABELS[unit] ? ` ${UNIT_LABELS[unit]}` : ""}`;
const MAX_GR = 100_000_000_00; // 100 mln zł

const isInt = (value, min = 0, max = MAX_GR) => Number.isInteger(value) && value >= min && value <= max;
const cleanText = (value, max) => typeof value === "string" ? value.trim().slice(0, max) : "";

/** Half-up rounding of amount × bp / 10000 for non-negative integer amounts. */
export function percentOf(amountGr, bp) {
  const sign = amountGr < 0 ? -1 : 1;
  return sign * Math.floor((Math.abs(amountGr) * bp + 5000) / 10000);
}

function roundGr(value) {
  const fixed = Math.round(value * 1e6) / 1e6;
  return fixed < 0 ? -Math.floor(-fixed + 0.5) : Math.floor(fixed + 0.5);
}

export function formatNumberPl(value) {
  return String(Math.round(value * 1000) / 1000).replace(".", ",");
}

/** 125000 → "1 250,00 zł" (regular spaces, U+2212 minus). */
export function formatPln(amountGr) {
  const negative = amountGr < 0;
  const abs = Math.abs(Math.trunc(amountGr));
  const whole = String(Math.floor(abs / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  return `${negative ? "−" : ""}${whole},${String(abs % 100).padStart(2, "0")} zł`;
}

/** "1 250,00 zł" / "12.5" → grosze, or null. */
export function parsePlnToGr(input) {
  if (typeof input === "number") return Number.isFinite(input) ? roundGr(input * 100) : null;
  const text = String(input ?? "").replace(/[\s ]/g, "").replace(/zł|pln/gi, "").replace(",", ".");
  if (!/^-?\d+(\.\d{1,2})?$/.test(text)) return null;
  return roundGr(Number(text) * 100);
}

function formatPercent(bp) { return `${formatNumberPl(bp / 100)}%`; }

function normalizeCondition(when) {
  if (when == null) return null;
  if (typeof when !== "object" || !/^[a-z][a-z0-9_]{0,39}$/.test(String(when.param || ""))) throw new Error("Nieprawidłowy warunek dopłaty.");
  const condition = { param: when.param };
  if ("equals" in when) {
    if (!["string", "number", "boolean"].includes(typeof when.equals)) throw new Error("Nieprawidłowy warunek dopłaty.");
    condition.equals = typeof when.equals === "string" ? when.equals.slice(0, 80) : when.equals;
  }
  if ("gte" in when) { if (typeof when.gte !== "number" || !Number.isFinite(when.gte)) throw new Error("Nieprawidłowy warunek dopłaty."); condition.gte = when.gte; }
  if ("lte" in when) { if (typeof when.lte !== "number" || !Number.isFinite(when.lte)) throw new Error("Nieprawidłowy warunek dopłaty."); condition.lte = when.lte; }
  return condition;
}

/** Validates a service definition (from the database or the editor) and returns a canonical copy. Throws on anything unsafe. */
export function normalizeService(input) {
  if (!input || typeof input !== "object") throw new Error("Brak definicji usługi.");
  const name = cleanText(input.name, 120);
  if (!name) throw new Error("Usługa musi mieć nazwę.");
  const unit = QUOTE_UNITS.includes(input.unit) ? input.unit : null;
  if (!unit) throw new Error("Nieprawidłowa jednostka.");
  const vatBp = input.vatBp ?? 2300;
  if (!VAT_RATES_BP.includes(vatBp)) throw new Error("Stawka VAT musi wynosić 0, 5, 8 lub 23%.");
  const pricingMode = input.pricingMode === "range" ? "range" : "fixed";
  const basePriceGr = input.basePriceGr ?? 0;
  if (pricingMode === "fixed" && !isInt(basePriceGr)) throw new Error("Podaj cenę usługi.");
  const rangeMinGr = input.rangeMinGr ?? null, rangeMaxGr = input.rangeMaxGr ?? null;
  if (pricingMode === "range" && (!isInt(rangeMinGr) || !isInt(rangeMaxGr) || rangeMaxGr < rangeMinGr)) throw new Error("Widełki: kwota „do” nie może być niższa niż „od”.");
  const parameters = Array.isArray(input.parameters) ? input.parameters : [];
  if (parameters.length > 12) throw new Error("Usługa może mieć najwyżej 12 pytań do klienta.");
  const keys = new Set();
  const normalizedParams = parameters.map(param => {
    const key = String(param?.key || "");
    if (keys.has(key)) throw new Error("Dwa pytania do klienta mają tę samą nazwę.");
    if (!/^[a-z][a-z0-9_]{0,39}$/.test(key)) throw new Error("Nazwij pytanie do klienta, np. Powierzchnia.");
    keys.add(key);
    const type = PARAM_TYPES.includes(param.type) ? param.type : null;
    if (!type) throw new Error("Nieprawidłowy typ parametru.");
    const out = { key, label: cleanText(param.label, 120) || key, type, required: param.required !== false };
    if (type === "number") {
      if (param.min != null) { if (typeof param.min !== "number") throw new Error("Nieprawidłowe minimum."); out.min = param.min; }
      if (param.max != null) { if (typeof param.max !== "number") throw new Error("Nieprawidłowe maksimum."); out.max = param.max; }
    }
    if (type === "choice") {
      const options = Array.isArray(param.options) ? [...new Set(param.options.map(option => cleanText(option, 80)).filter(Boolean))].slice(0, 20) : [];
      if (!options.length) throw new Error("Podaj opcje do wyboru, oddzielone przecinkami.");
      out.options = options;
    }
    return out;
  });
  const quantityParam = input.quantityParam ? String(input.quantityParam) : null;
  if (quantityParam && normalizedParams.find(param => param.key === quantityParam)?.type !== "number") throw new Error("Parametr ilości musi być liczbą.");
  const timesParam = input.timesParam ? String(input.timesParam) : null;
  if (timesParam && (!quantityParam || timesParam === quantityParam || normalizedParams.find(param => param.key === timesParam)?.type !== "number")) throw new Error("Sprawdź, przez co mnożymy cenę.");
  // Osobne ceny grup liczymy tylko od stałej ceny: widełki mają jedną parę kwot.
  const rates = pricingMode === "fixed" && Array.isArray(input.rates) ? input.rates : [];
  if (rates.length > 5) throw new Error("Usługa może mieć najwyżej 5 dodatkowych cen.");
  const priced = new Set([quantityParam, timesParam]);
  const normalizedRates = rates.map(rate => {
    const param = normalizedParams.find(item => item.key === rate?.param);
    if (!quantityParam || param?.type !== "number" || priced.has(param.key)) throw new Error("Sprawdź, kogo dotyczy każda cena.");
    if (!isInt(rate.amountGr)) throw new Error(`Podaj cenę: ${param.label}.`);
    priced.add(param.key);
    return { param: param.key, amountGr: rate.amountGr };
  });
  const modifiers = Array.isArray(input.modifiers) ? input.modifiers : [];
  if (modifiers.length > 20) throw new Error("Maksymalnie 20 dopłat i rabatów.");
  const normalizedModifiers = modifiers.map(modifier => {
    const type = MODIFIER_TYPES.includes(modifier?.type) ? modifier.type : null;
    if (!type) throw new Error("Nieznany rodzaj dopłaty.");
    const label = cleanText(modifier.label, 120);
    if (!label) throw new Error("Podaj nazwę dopłaty lub rabatu.");
    const out = { type, label, when: normalizeCondition(modifier.when) };
    if (type === "multiplier" || type === "discount") {
      if (!isInt(modifier.percentBp, 1, type === "discount" ? 10000 : 100000)) throw new Error("Podaj procent dopłaty lub rabatu.");
      out.percentBp = modifier.percentBp;
    }
    if (type === "surcharge" || type === "per_unit_over") {
      if (!isInt(modifier.amountGr, 1)) throw new Error("Podaj kwotę dopłaty.");
      out.amountGr = modifier.amountGr;
    }
    if (type === "per_unit_over") {
      if (!keys.has(modifier.param)) throw new Error("Wybierz pytanie, od którego liczyć dopłatę za jednostkę.");
      if (typeof modifier.threshold !== "number" || modifier.threshold < 0) throw new Error("Nieprawidłowy próg.");
      out.param = modifier.param; out.threshold = modifier.threshold;
    }
    return out;
  });
  return {
    id: String(input.id || ""), name, description: cleanText(input.description, 600), unit, vatBp, pricingMode,
    basePriceGr: pricingMode === "fixed" ? basePriceGr : 0, rangeMinGr: pricingMode === "range" ? rangeMinGr : null, rangeMaxGr: pricingMode === "range" ? rangeMaxGr : null,
    quantityParam, timesParam, rates: normalizedRates, parameters: normalizedParams, modifiers: normalizedModifiers,
  };
}

function parseNumber(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const match = String(value ?? "").replace(/\s/g, "").match(/-?\d+(?:[.,]\d+)?/);
  return match ? Number(match[0].replace(",", ".")) : null;
}

function parseBoolean(value) {
  if (typeof value === "boolean") return value;
  const text = String(value ?? "").trim().toLowerCase();
  if (["tak", "true", "1", "yes", "t", "y"].includes(text)) return true;
  if (["nie", "false", "0", "no", "n"].includes(text)) return false;
  return null;
}

const isBlank = value => value === undefined || value === null || (typeof value === "string" && !value.trim());

/** Coerces chat/editor values to the parameter types and lists what is missing or wrong. */
export function validateQuoteParams(service, params = {}) {
  const values = {}, missing = [], errors = {};
  for (const param of service.parameters) {
    const raw = params?.[param.key];
    if (isBlank(raw)) {
      if (param.type === "boolean" && !param.required) values[param.key] = false;
      else if (param.required) missing.push(param.key);
      continue;
    }
    if (param.type === "number") {
      const number = parseNumber(raw);
      if (number === null) { errors[param.key] = `Podaj liczbę: ${param.label}.`; continue; }
      if (param.min != null && number < param.min) { errors[param.key] = `${param.label}: minimum ${formatNumberPl(param.min)}.`; continue; }
      if (param.max != null && number > param.max) { errors[param.key] = `${param.label}: maksimum ${formatNumberPl(param.max)}.`; continue; }
      if (number < 0) { errors[param.key] = `${param.label}: wartość nie może być ujemna.`; continue; }
      values[param.key] = number;
    } else if (param.type === "boolean") {
      const bool = parseBoolean(raw);
      if (bool === null) errors[param.key] = `${param.label}: odpowiedz tak lub nie.`;
      else values[param.key] = bool;
    } else if (param.type === "choice") {
      const option = param.options.find(item => item.toLowerCase() === String(raw).trim().toLowerCase());
      if (!option) errors[param.key] = `${param.label}: wybierz jedną z opcji (${param.options.join(", ")}).`;
      else values[param.key] = option;
    } else {
      values[param.key] = String(raw).trim().slice(0, 200);
    }
  }
  return { ok: !missing.length && !Object.keys(errors).length, values, missing, errors };
}

function conditionMet(when, values) {
  if (!when) return true;
  const value = values[when.param];
  if ("equals" in when) {
    if (typeof when.equals === "string" ? String(value ?? "").toLowerCase() !== when.equals.toLowerCase() : value !== when.equals) return false;
  }
  if ("gte" in when && !(typeof value === "number" && value >= when.gte)) return false;
  if ("lte" in when && !(typeof value === "number" && value <= when.lte)) return false;
  return true;
}

function priceOnce(service, values, settings, basePriceGr) {
  const times = service.timesParam ? values[service.timesParam] : 1;
  const groups = [{ param: service.quantityParam, amountGr: basePriceGr }, ...service.rates].map(group => ({ ...group, count: group.param ? values[group.param] ?? 0 : 1 }));
  const quantity = groups.reduce((sum, group) => sum + group.count, 0);
  const lines = groups.filter(group => group.count > 0).map(group => {
    // „Śniadanie, dzieci (50,00 zł × 2 osoby × 4 doby)”: klient widzi całe mnożenie.
    const name = service.rates.length ? `${service.name}, ${service.parameters.find(param => param.key === group.param).label.toLocaleLowerCase("pl")}` : service.name;
    const count = amountWithUnit(group.count, service.unit), price = formatPln(group.amountGr);
    const nights = service.unit === "osobodoba" ? `${formatNumberPl(times)} ${pluralPl(times, NIGHTS)}` : formatNumberPl(times);
    return { kind: "base", label: !service.quantityParam ? name : service.timesParam ? `${name} (${price} × ${count} × ${nights})` : `${name} (${count} × ${price})`, amountGr: roundGr(group.amountGr * group.count * times) };
  });
  const baseAmount = lines.reduce((sum, line) => sum + line.amountGr, 0);
  let subtotal = baseAmount;
  const active = service.modifiers.filter(modifier => conditionMet(modifier.when, values));
  for (const modifier of active.filter(item => item.type === "multiplier")) {
    const amount = percentOf(baseAmount, modifier.percentBp);
    lines.push({ kind: "multiplier", label: `${modifier.label} (+${formatPercent(modifier.percentBp)})`, amountGr: amount });
    subtotal += amount;
  }
  for (const modifier of active.filter(item => item.type === "per_unit_over")) {
    const over = Math.max(0, (Number(values[modifier.param]) || 0) - modifier.threshold);
    if (!over) continue;
    const amount = roundGr(over * modifier.amountGr);
    lines.push({ kind: "per_unit_over", label: `${modifier.label} (${formatNumberPl(over)} × ${formatPln(modifier.amountGr)})`, amountGr: amount });
    subtotal += amount;
  }
  for (const modifier of active.filter(item => item.type === "surcharge")) {
    lines.push({ kind: "surcharge", label: modifier.label, amountGr: modifier.amountGr });
    subtotal += modifier.amountGr;
  }
  for (const modifier of active.filter(item => item.type === "discount")) {
    const amount = -percentOf(subtotal, modifier.percentBp);
    lines.push({ kind: "discount", label: `${modifier.label} (−${formatPercent(modifier.percentBp)})`, amountGr: amount });
    subtotal += amount;
  }
  let minApplied = false;
  const minOrderGr = isInt(settings?.minOrderGr) ? settings.minOrderGr : 0;
  if (subtotal < minOrderGr) {
    lines.push({ kind: "minimum", label: "Wyrównanie do minimalnej kwoty zlecenia", amountGr: minOrderGr - subtotal });
    subtotal = minOrderGr;
    minApplied = true;
  }
  const vatGr = percentOf(subtotal, service.vatBp);
  return { netGr: subtotal, vatGr, grossGr: subtotal + vatGr, lines, minApplied, quantity };
}

/**
 * Prices a normalized service. Returns { ok:false, missing, errors } when the
 * parameters are incomplete, otherwise the amounts and the line breakdown.
 * Range services return the "do" amounts at the top level and both ends in `range`.
 */
export function calculateQuote(service, params, settings = {}) {
  const validation = validateQuoteParams(service, params);
  if (!validation.ok) return { ok: false, missing: validation.missing, errors: validation.errors };
  const counted = [service.quantityParam, ...service.rates.map(rate => rate.param)].filter(Boolean), { values } = validation;
  const problem = (key, text) => ({ ok: false, missing: [], errors: { [key]: text } });
  if (counted.length && !counted.some(key => values[key] > 0)) return problem(service.quantityParam, "Ilość musi być większa od zera.");
  if (service.timesParam && !(values[service.timesParam] > 0)) return problem(service.timesParam, "Ilość musi być większa od zera.");
  const broken = COUNTED[service.unit] && [...counted, service.timesParam].find(key => key && values[key] !== undefined && !Number.isInteger(values[key]));
  if (broken) return problem(broken, `${service.parameters.find(param => param.key === broken).label}: podaj pełną liczbę.`);
  if (service.pricingMode === "range") {
    const min = priceOnce(service, validation.values, settings, service.rangeMinGr);
    const max = priceOnce(service, validation.values, settings, service.rangeMaxGr);
    return { ok: true, values: validation.values, vatBp: service.vatBp, ...max, range: { min: { netGr: min.netGr, vatGr: min.vatGr, grossGr: min.grossGr, lines: min.lines }, max: { netGr: max.netGr, vatGr: max.vatGr, grossGr: max.grossGr, lines: max.lines } } };
  }
  return { ok: true, values: validation.values, vatBp: service.vatBp, ...priceOnce(service, validation.values, settings, service.basePriceGr), range: null };
}

/** What the AI may see: services and the parameters to ask about — never prices. */
export function priceListForAi(services) {
  return services.map(service => ({
    id: service.id, name: service.name, description: service.description, unit: service.unit,
    parameters: service.parameters.map(param => ({ key: param.key, label: param.label, type: param.type, required: param.required, ...(param.options ? { options: param.options } : {}) })),
  }));
}

/** Maps a database row (snake_case) to the engine's input. */
export function serviceFromRow(row) {
  return normalizeService({
    id: row.id, name: row.name, description: row.description, unit: row.unit, vatBp: row.vat_bp, pricingMode: row.pricing_mode,
    basePriceGr: row.base_price_gr, rangeMinGr: row.range_min_gr, rangeMaxGr: row.range_max_gr, quantityParam: row.quantity_param, timesParam: row.times_param, rates: row.rates,
    parameters: row.parameters, modifiers: row.modifiers,
  });
}

/** Human summary of the price for chat/mail ("1 250,00 zł brutto" or "od … do … brutto"). */
export function describeTotal(result) {
  if (result.range) return `od ${formatPln(result.range.min.grossGr)} do ${formatPln(result.range.max.grossGr)} brutto`;
  return `${formatPln(result.grossGr)} brutto`;
}
