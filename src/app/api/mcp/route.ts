import { NextRequest, NextResponse } from "next/server";
import { networkHash } from "@/lib/booking/public";
import { hasSameOrigin } from "@/lib/http";
import { bookingServer } from "@/lib/mcp/booking-tools";
import { answerMcp, mcpError, type McpAnswer } from "@/lib/mcp/protocol";
import { createServiceClient } from "@/lib/supabase/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const MAX_BODY = 20_000;

const send = ({ status, body }: McpAnswer, headers: Record<string, string> = {}) => new NextResponse(body && JSON.stringify(body), { status, headers: { ...(body ? { "Content-Type": "application/json; charset=utf-8" } : {}), "Cache-Control": "no-store", ...headers } });

/** Treść żądania albo null, gdy jest za duża. Nagłówek z rozmiarem bywa pominięty, więc liczymy też to, co naprawdę przyszło. */
async function readBody(request: NextRequest) {
  if (Number(request.headers.get("content-length")) > MAX_BODY) return null;
  const reader = request.body?.getReader(), parts: Uint8Array[] = [];
  for (let size = 0; reader;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY) { await reader.cancel(); return null; }
    parts.push(value);
  }
  return Buffer.concat(parts).toString("utf8");
}

/**
 * Serwer MCP: asystent AI klienta sprawdza wolne terminy i umawia wizytę w firmie, która na to pozwoliła.
 * Bez logowania, tak jak strona rezerwacji. Nie czyta ciasteczek, a obce strony w przeglądarce odrzuca.
 */
export async function POST(request: NextRequest) {
  if (request.headers.get("origin") && !hasSameOrigin(request)) return send(mcpError(403, null, -32600, "Origin not allowed"));
  const text = await readBody(request);
  if (text === null) return send(mcpError(413, null, -32600, "Request too large"));
  return send(await answerMcp({ text, headers: request.headers }, bookingServer({ service: createServiceClient(), requestHash: organizationId => networkHash(request, organizationId) })));
}

/** Nie trzymamy sesji ani otwartych połączeń, więc zostaje samo POST. */
const onlyPost = () => send(mcpError(405, null, -32600, "Method not allowed"), { Allow: "POST" });
export { onlyPost as GET, onlyPost as DELETE };
