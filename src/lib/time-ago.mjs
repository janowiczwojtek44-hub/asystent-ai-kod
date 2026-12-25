// „2 min temu”, „3 godz. temu” — krótko i bez odmiany liczebników (skróty).
import { formatWarsaw } from "./warsaw-time.mjs";

export function timeAgo(value, now = Date.now()) {
  const time = value instanceof Date ? value.getTime() : Date.parse(value);
  if (!Number.isFinite(time)) return "";
  const minutes = Math.floor((now - time) / 60000);
  if (minutes < 1) return "przed chwilą";
  if (minutes < 60) return `${minutes} min temu`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} godz. temu`;
  return formatWarsaw(new Date(time), new Date(now));
}
