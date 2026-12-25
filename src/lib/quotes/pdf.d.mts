export function buildQuotePdf(input: {
  quote: Record<string, unknown> & { number: string; lines?: Array<{ label: string; amountGr: number }> };
  company: { name?: string; address?: string; phone?: string; email?: string; taxId?: string; bankAccount?: string };
  settings?: { paymentTerms?: string; offerNotes?: string };
  fonts: { regular: Uint8Array | ArrayBuffer; bold: Uint8Array | ArrayBuffer };
  logo?: { bytes: Uint8Array | ArrayBuffer; type: "png" | "jpg" } | null;
  /** Adres strony oferty; podany tylko, gdy klient może ją jeszcze przyjąć. */
  link?: string;
}): Promise<Uint8Array>;
export function wrap(text: string, font: { widthOfTextAtSize(text: string, size: number): number }, size: number, width: number): string[];
