/** Contact for buying a plan. Payment is handled privately; the administrator then assigns the package. */
export const SALES_CONTACT = {
  phone: "+48 667 015 186",
  phoneHref: "tel:+48667015186",
  email: "kontakt.asystent.ai@gmail.com",
};

export function planMailto(planName: string, accountEmail: string) {
  const subject = `Zakup planu ${planName} — Asystent AI`;
  const body = `Dzień dobry,\n\nchcę wykupić plan „${planName}” w Asystencie AI.\nE-mail mojego konta: ${accountEmail}\n\nProszę o dane do płatności.`;
  return `mailto:${SALES_CONTACT.email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}
