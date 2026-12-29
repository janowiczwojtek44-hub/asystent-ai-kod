import type { Deposit } from "./deposit.mjs";

export type VisitMessageVisit = {
  /** Potrzebny do tytułu przelewu, gdy wizyta czeka na zaliczkę. */
  id?: string; kind: string; status: string; title: string; startsAt: string; endsAt: string; people?: number | null; priceGr?: number | null; priceFrom?: boolean; address?: string;
  clientName?: string | null; place?: string | null; prepNote?: string; resource?: string | null; resourceKind?: string | null;
  /** Numer i opis pokoju. Gość widzi je tylko, gdy sam ten pokój wybrał (roomChosen). arrival: godzina przyjazdu „18:30”. */
  roomNumber?: string | null; roomNote?: string | null; roomChosen?: boolean; arrival?: string | null;
};
export type VisitMessageData = {
  visit: VisitMessageVisit;
  deposit?: Deposit | null; pay?: { account: string | null; name: string; blik: string | null } | null;
  settings: { trade: string; slug?: string | null; cancelWindowH: number; signature: string; rules?: string; depositTerms?: string; askArrival?: boolean; arrivalPhone?: string | null };
  business: { name?: string | null; address?: string | null; phone?: string | null; reviewUrl?: string | null };
};
export type ClientEmailType = "confirm" | "received" | "accepted" | "moved" | "cancelled" | "remind_day" | "remind_soon" | "review" | "recall" | "deposit" | "deposit_remind" | "paid" | "released" | "arrival" | "offer";
export type OwnerEmailType = "new" | "cancelled" | "moved" | "filled" | "arrival" | "deposit_sent" | "deposit_late" | "released";
export type ClientSmsType = "remind" | "confirm" | "moved" | "cancelled" | "early" | "invite" | "onway" | "late" | "deposit" | "paid" | "arrival";
export type EmailText = { subject: string; body: string };
export declare function money(gr: number): string;
export declare function whenText(instant: string | Date, now: Date): string;
export declare function visitSummary(visit: Pick<VisitMessageVisit, "kind" | "title" | "startsAt">, now: Date): string;
export declare function clientEmail(type: ClientEmailType, data: VisitMessageData, options?: { now?: Date; visitUrl?: string; bookingUrl?: string; freeAt?: string; freeTo?: string }): EmailText;
export declare function clientSms(type: ClientSmsType, data: VisitMessageData, options?: { now?: Date; visitUrl?: string; bookingUrl?: string; freeAt?: string }): string;
export declare function ownerEmail(type: OwnerEmailType, data: VisitMessageData & { client?: { phone?: string | null; email?: string | null; note?: string } }, options?: { now?: Date; calendarUrl?: string; recoveredGr?: number | null; previousStartsAt?: string; previousArrival?: string }): EmailText;
export type BriefVisit = VisitMessageVisit & { clientPhone?: string | null; deposit?: Deposit | null; details?: Record<string, string>; clientNote?: string };
export declare function briefEmail(data: { business: { name?: string | null }; visits: BriefVisit[]; trade?: string; fields?: Array<{ key: string; label: string }>; askArrival?: boolean }, options?: { now?: Date; calendarUrl?: string; trade?: string }): EmailText;
export declare function smsHref(phone: string, text: string): string;
export declare function whatsappHref(phone: string, text: string): string;
