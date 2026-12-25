import type { z } from "zod";

/** Biblioteka ma własne, angielskie opisy (np. „Invalid input: expected string”). Użytkownik widzi tylko nasze. */
const BUILT_IN = /^(Invalid|Too (big|small)|Unrecognized|Expected|Required)/;

const ours = (error: z.ZodError) => error.issues.find(issue => !BUILT_IN.test(issue.message));

/** Pierwszy opis błędu, który da się pokazać. Gdy są same techniczne, zdanie zapasowe. */
export const firstIssue = (error: z.ZodError, fallback = "Sprawdź wpisane dane.") => ours(error)?.message || fallback;

/** Pole, którego dotyczy pokazany opis. */
export const issueField = (error: z.ZodError) => String((ours(error) || error.issues[0])?.path[0] ?? "");
