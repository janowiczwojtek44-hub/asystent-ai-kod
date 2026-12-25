// Kolor nieba o danej godzinie. „Doba firmy” na stronie głównej, w Kalendarzu, na Starcie
// i w rezerwacji online ma ten sam motyw, a wschód i zachód są prawdziwe dla środka Polski.
import { atWarsaw } from "../booking/time.mjs";

const RAD = Math.PI / 180, LATITUDE = 52.1, LONGITUDE = 19.4;
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

/** Położenie słońca danego dnia: deklinacja (radiany) i godzina, o której jest najwyżej. */
function orbit(day) {
  const noon = atWarsaw(day, 720), dayOfYear = Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${day.slice(0, 4)}-01-01T00:00:00Z`)) / 86400000) + 1;
  const angle = (2 * Math.PI * (dayOfYear - 81)) / 364, equation = 9.87 * Math.sin(2 * angle) - 7.53 * Math.cos(angle) - 1.5 * Math.sin(angle);
  const declination = 23.44 * Math.sin((2 * Math.PI * (284 + dayOfYear)) / 365) * RAD;
  const offset = 720 - (noon.getUTCHours() * 60 + noon.getUTCMinutes());
  return { declination, middle: 720 - 4 * LONGITUDE - equation + offset };
}

/** Wschód, zachód i zmierzchy (słońce 6° pod horyzontem) w minutach czasu polskiego. */
export function sunTimes(day) {
  const { declination, middle } = orbit(day);
  const half = altitude => (Math.acos(clamp((Math.sin(altitude * RAD) - Math.sin(LATITUDE * RAD) * Math.sin(declination)) / (Math.cos(LATITUDE * RAD) * Math.cos(declination)), -1, 1)) / RAD) * 4;
  const day0 = half(-0.833), twilight = half(-6);
  return { dawn: Math.round(middle - twilight), sunrise: Math.round(middle - day0), sunset: Math.round(middle + day0), dusk: Math.round(middle + twilight) };
}

const NIGHT = "#0d1330", LATE = "#1a2350", VIOLET = "#54468c", ROSE = "#c9708a", PEACH = "#f0a878", GOLD = "#f7d39a", MORNING = "#a9cdf7", DAY = "#7db1f5", GLOW = "#f4b26a";
const channel = (hex, index) => parseInt(hex.slice(1 + index * 2, 3 + index * 2), 16);
const mix = (from, to, part) => `#${[0, 1, 2].map(index => Math.round(channel(from, index) + (channel(to, index) - channel(from, index)) * part).toString(16).padStart(2, "0")).join("")}`;

/** Przystanki koloru od północy do północy, rosnąco. */
export function skyStops(day) {
  const { dawn, sunrise, sunset, dusk } = sunTimes(day);
  return [[0, NIGHT], [dawn - 50, LATE], [dawn, VIOLET], [Math.round((dawn + sunrise) / 2), ROSE], [sunrise, PEACH], [sunrise + 25, GOLD], [sunrise + 70, MORNING], [720, DAY],
    [sunset - 80, MORNING], [sunset - 25, GOLD], [sunset, GLOW], [Math.round((sunset + dusk) / 2), ROSE], [dusk, VIOLET], [dusk + 50, LATE], [1440, NIGHT]].map(([at, color]) => [clamp(at, 0, 1440), color]);
}

/** Kolor nieba w danej minucie doby. */
export function skyColor(day, minutes) {
  const stops = skyStops(day), at = clamp(minutes, 0, 1440), next = stops.findIndex(([stop]) => stop >= at);
  if (next <= 0) return stops[0][1];
  const [from, low] = stops[next - 1], [to, high] = stops[next];
  return to === from ? high : mix(low, high, (at - from) / (to - from));
}

/** Gradient CSS dla wycinka doby (domyślnie cała). */
export function skyGradient(day, { from = 0, to = 1440, direction = "to right" } = {}) {
  const inside = skyStops(day).filter(([at]) => at > from && at < to), at = minutes => `${Math.round(((minutes - from) / (to - from)) * 1000) / 10}%`;
  return `linear-gradient(${direction}, ${[[from, skyColor(day, from)], ...inside, [to, skyColor(day, to)]].map(([minutes, color]) => `${color} ${at(minutes)}`).join(", ")})`;
}

/** Wysokość słońca nad horyzontem w stopniach; ujemna, gdy zaszło. */
export function sunAltitude(day, minutes) {
  const { declination, middle } = orbit(day), turn = ((minutes - middle) / 1440) * 2 * Math.PI;
  return Math.asin(Math.sin(LATITUDE * RAD) * Math.sin(declination) + Math.cos(LATITUDE * RAD) * Math.cos(declination) * Math.cos(turn)) / RAD;
}

/** Kolor góry nieba zależy tylko od wysokości słońca: o zachodzie zostaje niebieski, choć horyzont już płonie. */
const ZENITH = [[-18, "#141b40"], [-10, "#1c2656"], [-6, "#2f3373"], [-3, "#4a4f96"], [0, "#5872b8"], [4, "#5a8dd6"], [12, "#5a94e8"], [60, "#4c8be6"]];
function zenith(altitude) {
  const next = ZENITH.findIndex(([at]) => at >= altitude);
  if (next === 0) return ZENITH[0][1];
  if (next < 0) return ZENITH[ZENITH.length - 1][1];
  const [from, low] = ZENITH[next - 1], [to, high] = ZENITH[next];
  return mix(low, high, (altitude - from) / (to - from));
}

/** Widok nieba o danej godzinie: trzy kolory od góry do horyzontu, położenie słońca i księżyca w pełni (zawsze naprzeciw słońca), gwiazdy. */
export function skyScene(day, minutes) {
  const altitude = sunAltitude(day, minutes), color = skyColor(day, minutes), top = zenith(altitude), warm = clamp(1 - Math.abs(altitude - 0.5) / 6, 0, 1);
  const low = altitude > 0 ? mix(color, "#ffffff", clamp(altitude / 25, 0, 1) * 0.45) : altitude < -6 ? mix(color, VIOLET, 0.3) : color;
  return {
    top, mid: mix(mix(top, low, 0.5), "#e58fa6", warm * 0.55), low,
    sun: { x: minutes / 1440, altitude }, moon: { x: ((minutes + 720) % 1440) / 1440, altitude: -altitude }, stars: Math.round(clamp((-altitude - 4) / 10, 0, 1) * 100) / 100,
  };
}

const NAVY = "#0b1a45";
const linear = value => { const part = value / 255; return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4; };
/** Kontrast białego tekstu na danym kolorze (WCAG). */
export const whiteContrast = color => 1.05 / (0.2126 * linear(channel(color, 0)) + 0.7152 * linear(channel(color, 1)) + 0.0722 * linear(channel(color, 2)) + 0.05);
function readable(color) {
  let next = color;
  for (let part = 0.05; whiteContrast(next) < 4.8 && part < 1; part += 0.05) next = mix(color, NAVY, part);
  return next;
}

/**
 * Niebo na stronę główną: ten sam ruch słońca, ale góra jest głęboka jak wysoko w górach. Dzięki temu biały napis ma
 * kontrast co najmniej 4,8 o każdej porze, a jasne kolory zostają przy dachach. `dark`: jak bardzo jest ciemno na ulicy (0–1).
 */
export function deepSky(day, minutes) {
  const { top, mid, low, sun, moon, stars } = skyScene(day, minutes);
  return { top: readable(mix(top, NAVY, 0.42)), deep: readable(mix(top, mid, 0.35)), mid, low: mix(low, "#565cb4", clamp((-sun.altitude - 4) / 10, 0, 1) * 0.3), sun, moon, stars, dark: Math.round(clamp((8 - sun.altitude) / 14, 0, 1) * 100) / 100 };
}

/** Noc, świt, dzień albo zmierzch — do opisów i ikon. */
export function skyPhase(day, minutes) {
  const { dawn, sunrise, sunset, dusk } = sunTimes(day);
  return minutes < dawn || minutes >= dusk ? "night" : minutes < sunrise + 40 ? "dawn" : minutes < sunset - 40 ? "day" : "dusk";
}
