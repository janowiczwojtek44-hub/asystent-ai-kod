export type Offer = { id: string; name: string; price: string; description: string; features: string[]; answers?: number };

const amount = (offer: Offer) => Number.parseFloat(offer.price.replace(/\s/g, "").replace(",", ".")) || 0;
/** Cena najtańszego planu na górę strony. Pusta, gdy żaden plan nie ma kwoty. */
export function startingPrice(offers: Offer[]) {
  return comparePlans(offers.filter(offer => amount(offer) > 0))[0]?.value || "";
}

/** Od najtańszego. Droższy plan pokazuje tylko to, co ma ponad tańszy, zamiast powtarzać całą listę. */
export function comparePlans(offers: Offer[]) {
  const sorted = [...offers].sort((left, right) => amount(left) - amount(right));
  return sorted.map((offer, index) => {
    const smaller = sorted[index - 1], contains = Boolean(smaller?.features.length) && smaller.features.every(feature => offer.features.includes(feature));
    const [, value = offer.price] = offer.price.match(/^\s*([\d\s.,]+)/) || [], numeric = /\d/.test(offer.price);
    return { ...offer, value: numeric ? `${value.trim()} zł` : offer.price || "Wycena indywidualna", monthly: numeric, includes: contains ? smaller.name : "", features: contains ? offer.features.filter(feature => !smaller.features.includes(feature)) : offer.features };
  });
}
