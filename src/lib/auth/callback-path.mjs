/**
 * Dokąd prowadzi link z e-maila. Hasło do wymiany kodu leży w przeglądarce, w której założono konto. Kto założył je
 * w przeglądarce Facebooka, a link otworzył w Chrome albo Safari, ma już potwierdzony adres i musi się tylko zalogować.
 */
export function callbackPath({ signedIn, type = null, redirectType = null, errorCode = "" }) {
  const recovery = type === "recovery" || ["recovery", "PASSWORD_RECOVERY"].includes(redirectType || "");
  if (signedIn) return recovery ? "/auth/update-password" : "/";
  if (errorCode === "pkce_code_verifier_not_found") return "/?auth=confirmed";
  return "/?auth=error";
}
