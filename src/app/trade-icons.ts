/** Ikona branży: ta sama w kreatorze, na stronie głównej i na podstronach branż. */
export const TRADE_ICONS: Record<string, string> = {
  fryzjer: "scissor", barber: "brush", kosmetyka: "magic-star", masaz: "heart", trener: "weight", mechanik: "car", detailing: "smart-car", remonty: "brush-square", instalator: "flash", sprzatanie: "broom", ogrody: "tree-2",
  fotograf: "camera", groomer: "pet", korepetycje: "teacher", "nauka-jazdy": "driving", noclegi: "house-2", gastronomia: "coffee", catering: "cake", tatuaz: "edit-2", biuro: "briefcase", inna: "category",
};
export const tradeIcon = (key: string) => TRADE_ICONS[key] || TRADE_ICONS.inna;
