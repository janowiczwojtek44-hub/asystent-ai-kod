import AppIcon from "@/app/app-icon";
import { SALES_CONTACT } from "@/lib/sales-contact";
import { setupHelpMailto, SUPPORT_EMAIL } from "@/lib/support-contact";

/** „Potrzebujesz pomocy?” z adresem i telefonem. To samo miejsce i te same słowa wszędzie, gdzie coś się konfiguruje. */
export default function SetupHelp({ compact = false }: { compact?: boolean }) {
  const phone = <a href={SALES_CONTACT.phoneHref}>{SALES_CONTACT.phone}</a>, mail = <a href={setupHelpMailto()}>{SUPPORT_EMAIL}</a>;
  if (compact) return <p className="setup-help-line">Potrzebujesz pomocy? Zadzwoń: {phone} albo napisz: {mail}</p>;
  return <aside className="setup-help" aria-label="Pomoc w konfiguracji">
    <span className="setup-help-icon" aria-hidden="true"><AppIcon name="call" size={20} /></span>
    <div><strong>Potrzebujesz pomocy w konfiguracji?</strong><p>Napisz albo zadzwoń. Pomożemy ustawić wszystko krok po kroku.</p></div>
    <p className="setup-help-contact">{phone}{mail}</p>
  </aside>;
}
