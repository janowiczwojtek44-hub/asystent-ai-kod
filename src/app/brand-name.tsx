import { BRAND, BRAND_TAGLINE } from "@/lib/brand.mjs";

/** Nazwa z dopiskiem, dla osób, które widzą nas pierwszy raz. Dopisek schodzi pod nazwę, gdy brakuje miejsca. */
export default function BrandName() {
  return <span className="brand-name">{BRAND}<small>{BRAND_TAGLINE}</small></span>;
}
