export type CalendarPeriod = { timeMin: string; timeMax: string; fetchImpl?: typeof fetch };
export type GoogleCalendarEventInput = { summary: string; description?: string; start: { dateTime: string; timeZone: string }; end: { dateTime: string; timeZone: string } };
export class GoogleCalendarError extends Error { constructor(code: string, message: string, status?: number); code: string; status: number; }
export function refreshGoogleAccessToken(tokens: OAuthTokenBundle, config: { clientId: string; clientSecret: string; fetchImpl?: typeof fetch }): Promise<{ tokens: OAuthTokenBundle; expiresAt: string }>;
export function listGoogleCalendars(accessToken: string, options?: { fetchImpl?: typeof fetch }): Promise<Array<{ id: string; summary: string; primary: boolean; accessRole: string; timeZone: string }>>;
export function listGoogleEvents(accessToken: string, calendarId: string, period: CalendarPeriod): Promise<Array<{ id: string; summary: string; description: string; start: string; end: string; htmlLink: string; status: string; transparency: string }>>;
export function findGoogleEventByIdempotencyKey(accessToken: string, calendarId: string, idempotencyKey: string, options?: { fetchImpl?: typeof fetch }): Promise<{ id: string; status?: string; summary?: string; extendedProperties?: { private?: Record<string, string> } } | null>;
export function getGoogleFreeBusy(accessToken: string, calendarId: string, period: CalendarPeriod): Promise<Array<{ start: string; end: string }>>;
export function createGoogleEvent(accessToken: string, calendarId: string, event: GoogleCalendarEventInput, options?: { fetchImpl?: typeof fetch }): Promise<{ id: string; summary: string; status: string }>;
export function createGoogleEventIfAvailable(accessToken: string, calendarId: string, event: GoogleCalendarEventInput, options?: { fetchImpl?: typeof fetch; idempotencyKey?: string; requestHash?: string }): Promise<{ id: string; summary: string; status: string }>;
export function updateGoogleEvent(accessToken: string, calendarId: string, eventId: string, event: GoogleCalendarEventInput, options?: { fetchImpl?: typeof fetch }): Promise<{ id: string; summary: string; status: string }>;
export function updateGoogleEventIfAvailable(accessToken: string, calendarId: string, eventId: string, event: GoogleCalendarEventInput, options?: { fetchImpl?: typeof fetch }): Promise<{ id: string; summary: string; status: string }>;
export function cancelGoogleEvent(accessToken: string, calendarId: string, eventId: string, options?: { fetchImpl?: typeof fetch }): Promise<boolean>;
export function isCalendarWriter(accessRole: string): boolean;
export function canManageGoogleCalendarRole(role: string): boolean;
export function resolveSoleManagedOrganization(memberships: Array<{ user_id: string; organization_id: string; role: string }> | null, userId: string): string | null;
export function hasTimeConflict(busyPeriods: Array<{ start: string; end: string }>, start: string, end: string): boolean;
export function hasCalendarScopes(scope: string): boolean;
import type { OAuthTokenBundle } from "./token-vault.mjs";

