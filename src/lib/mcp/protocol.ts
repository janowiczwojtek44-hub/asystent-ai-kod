// Serwer MCP (Model Context Protocol) bez zależności i bez stanu: jedno żądanie POST, jedna odpowiedź JSON.
// Zna bieżącą wersję protokołu, w której każde żądanie samo mówi, jaką wersją rozmawia (_meta i nagłówki),
// oraz starsze, w których klient zaczyna od „initialize”. Nie dotyka sieci ani bazy: narzędzia dostaje z zewnątrz.

export const CURRENT = "2026-07-28";
export const LEGACY = ["2025-11-25", "2025-06-18", "2025-03-26"];

/** Odpowiedź narzędzia: tekst dla asystenta. failed: nie wyszło i asystent powinien coś poprawić. */
export type ToolResult = { text: string; failed?: boolean };
export type McpTool = { name: string; title: string; description: string; inputSchema: Record<string, unknown>; annotations: Record<string, boolean>; run(args: Record<string, unknown>): Promise<ToolResult> };
export type McpServer = { info: { name: string; title: string; version: string }; instructions: string; tools: McpTool[] };
/** body null: sam kod HTTP, bez treści. */
export type McpAnswer = { status: number; body: Record<string, unknown> | null };

const META = "io.modelcontextprotocol/", HOUR = 3_600_000;
const CODE = { parse: -32700, request: -32600, method: -32601, params: -32602, header: -32020, version: -32022 };
type Id = string | number | null;
type Fields = Record<string, unknown>;

const isObject = (value: unknown): value is Fields => typeof value === "object" && value !== null && !Array.isArray(value);
export const mcpError = (status: number, id: Id, code: number, message: string, data?: Fields): McpAnswer => ({ status, body: { jsonrpc: "2.0", id, error: { code, message, ...(data ? { data } : {}) } } });
/** Nazwa w nagłówku bywa zakodowana (=?base64?…?=), gdy ma znaki spoza ASCII. */
const readName = (value: string | null) => { const coded = /^=\?base64\?([A-Za-z0-9+/=]*)\?=$/.exec(value || ""); return coded ? Buffer.from(coded[1], "base64").toString("utf8") : value; };

/** Żądanie w bieżącej wersji: nagłówki muszą mówić to samo co treść. null = wszystko się zgadza. */
function checkCurrent(id: Id, method: string, params: Fields, meta: Fields, headers: Headers): McpAnswer | null {
  const stated = meta[`${META}protocolVersion`], header = headers.get("mcp-protocol-version"), unsupported = (requested: unknown) => mcpError(400, id, CODE.version, "Unsupported protocol version", { supported: [CURRENT, ...LEGACY], requested });
  if (stated === undefined) return header === CURRENT ? mcpError(400, id, CODE.params, `Missing _meta field: ${META}protocolVersion`) : unsupported(header);
  if (stated !== header) return mcpError(400, id, CODE.header, "Header mismatch: MCP-Protocol-Version must equal the version in _meta");
  if (stated !== CURRENT) return unsupported(stated);
  if (headers.get("mcp-method") !== method) return mcpError(400, id, CODE.header, "Header mismatch: Mcp-Method must equal the request method");
  if (method === "tools/call" && readName(headers.get("mcp-name")) !== params.name) return mcpError(400, id, CODE.header, "Header mismatch: Mcp-Name must equal the tool name");
  return isObject(meta[`${META}clientCapabilities`]) ? null : mcpError(400, id, CODE.params, `Missing _meta field: ${META}clientCapabilities`);
}

/** Jedno żądanie JSON-RPC → kod HTTP i odpowiedź. Błąd narzędzia nigdy nie zdradza szczegółów serwera. */
export async function answerMcp({ text, headers }: { text: string; headers: Headers }, server: McpServer): Promise<McpAnswer> {
  let message: unknown;
  try { message = JSON.parse(text); } catch { return mcpError(400, null, CODE.parse, "Parse error"); }
  if (!isObject(message) || message.jsonrpc !== "2.0") return mcpError(400, null, CODE.request, "Expected a single JSON-RPC 2.0 request");
  const { id, method } = message;
  // O nic klienta nie pytamy, więc jego odpowiedź i powiadomienia tylko przyjmujemy.
  if (typeof method !== "string") return "result" in message || "error" in message ? { status: 202, body: null } : mcpError(400, null, CODE.request, "Missing method");
  if (id === undefined) return { status: 202, body: null };
  if (typeof id !== "string" && typeof id !== "number") return mcpError(400, null, CODE.request, "Request id must be a string or a number");
  if (message.params !== undefined && !isObject(message.params)) return mcpError(400, id, CODE.params, "Params must be an object");
  const params: Fields = isObject(message.params) ? message.params : {}, meta = isObject(params._meta) ? params._meta : {};

  const version = headers.get("mcp-protocol-version"), legacy = method === "initialize" || (meta[`${META}protocolVersion`] === undefined && (!version || LEGACY.includes(version)));
  if (!legacy) { const problem = checkCurrent(id, method, params, meta, headers); if (problem) return problem; }

  const reply = (result: Fields): McpAnswer => ({ status: 200, body: { jsonrpc: "2.0", id, result: legacy ? result : { resultType: "complete", ...result, _meta: { [`${META}serverInfo`]: server.info } } } });
  // W starszych wersjach 404 znaczy „sesja wygasła”, więc błąd idzie tam z kodem 200.
  const refuse = (status: number, code: number, text: string) => mcpError(legacy ? 200 : status, id, code, text);
  const fresh = legacy ? {} : { ttlMs: HOUR, cacheScope: "public" }, capabilities = { tools: {} };

  if (method === "initialize") return reply({ protocolVersion: LEGACY.includes(String(params.protocolVersion)) ? params.protocolVersion : LEGACY[0], capabilities, serverInfo: server.info, instructions: server.instructions });
  if (method === "ping" && legacy) return reply({});
  if (method === "server/discover" && !legacy) return reply({ supportedVersions: [CURRENT], capabilities, instructions: server.instructions, ...fresh });
  if (method === "tools/list") return reply({ tools: server.tools.map(({ name, title, description, inputSchema, annotations }) => ({ name, title, description, inputSchema, annotations })), ...fresh });
  if (method !== "tools/call") return refuse(404, CODE.method, "Method not found");

  const tool = server.tools.find(item => item.name === params.name);
  if (!tool) return refuse(400, CODE.params, "Unknown tool");
  let result: ToolResult;
  try { result = await tool.run(isObject(params.arguments) ? params.arguments : {}); }
  catch (error) {
    // Do logów idzie tylko rodzaj błędu: w argumentach są dane klienta.
    console.error("MCP tool failed", { tool: tool.name, error: error instanceof Error ? error.name : "unknown" });
    result = { text: "Serwer ma teraz chwilową przerwę. Spróbuj ponownie za kilka minut.", failed: true };
  }
  return reply({ content: [{ type: "text", text: result.text }], isError: Boolean(result.failed) });
}
