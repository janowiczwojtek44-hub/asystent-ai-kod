/** Zapytania ekranów aplikacji. Błąd ma zawsze polski opis (także bez internetu) i dane z serwera, np. kolizję terminu. */
export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly data: Record<string, unknown>) { super(message); }
}

/** `body` to dane wysyłane jako JSON albo gotowy plik (Blob, FormData). */
export async function api<T>(method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, body?: unknown): Promise<T> {
  let response: Response;
  const ready = body === undefined || body instanceof Blob || body instanceof FormData;
  try {
    response = await fetch(url, { method, cache: "no-store", headers: ready ? undefined : { "Content-Type": "application/json" }, body: ready ? body as BodyInit | undefined : JSON.stringify(body) });
  } catch { throw new ApiError("Brak połączenia z internetem. Spróbuj ponownie.", 0, {}); }
  const data = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok) throw new ApiError(typeof data.error === "string" ? data.error : response.status === 401 ? "Zaloguj się ponownie." : "Coś poszło nie tak. Spróbuj ponownie.", response.status, data);
  return data as T;
}
export { errorText } from "@/lib/ui/error-text.mjs";
