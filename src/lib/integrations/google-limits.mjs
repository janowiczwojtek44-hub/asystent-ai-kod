/**
 * Google odpowiada na zbyt częste zapytania kodem 403, tym samym co brak zgody. To nie jest wygasłe połączenie i samo mija po chwili.
 * `payload`: treść odpowiedzi z błędem.
 */
export function isGoogleRateLimit(payload) {
  const error = payload?.error;
  const reasons = [...(Array.isArray(error?.errors) ? error.errors : []), ...(Array.isArray(error?.details) ? error.details : [])].map(item => String(item?.reason || ""));
  return reasons.some(reason => /rate_?limit_?exceeded|daily_?limit_?exceeded|quota_?exceeded/i.test(reason));
}
