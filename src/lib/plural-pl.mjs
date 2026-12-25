/** Polish plural: forms = [one, few (2–4, not 12–14), many]. */
export function pluralPl(count, forms) {
  const n = Math.abs(Math.trunc(count));
  if (n === 1) return forms[0];
  const lastTwo = n % 100;
  const last = n % 10;
  return last >= 2 && last <= 4 && (lastTwo < 12 || lastTwo > 14) ? forms[1] : forms[2];
}
