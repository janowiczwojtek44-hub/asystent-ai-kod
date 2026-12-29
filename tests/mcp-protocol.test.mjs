import test from "node:test";
import assert from "node:assert/strict";
import "./helpers-alias.mjs";

const { answerMcp, CURRENT, LEGACY } = await import("@/lib/mcp/protocol");
const VERSION = "io.modelcontextprotocol/protocolVersion", CLIENT = "io.modelcontextprotocol/clientCapabilities", SERVER = "io.modelcontextprotocol/serverInfo";
const calls = [], server = {
  info: { name: "test", title: "Test", version: "1.0.0" }, instructions: "Najpierw pytaj.",
  tools: [
    { name: "echo", title: "Echo", description: "Powtarza.", inputSchema: { type: "object" }, annotations: { readOnlyHint: true }, run: async args => { calls.push(args); return { text: `echo ${args.co}`, failed: args.co === "zle" }; } },
    { name: "psuje", title: "Psuje", description: "Rzuca błąd.", inputSchema: { type: "object" }, annotations: {}, run: async () => { throw new TypeError("sekret bazy"); } },
  ],
};
const send = (message, headers = {}) => answerMcp({ text: typeof message === "string" ? message : JSON.stringify(message), headers: new Headers(headers) }, server);
/** Żądanie w bieżącej wersji; wszystko da się nadpisać, żeby sprawdzić braki. */
const modern = (method, params = {}, { headers = {}, meta = {} } = {}) => send(
  { jsonrpc: "2.0", id: 7, method, params: { ...params, _meta: { [VERSION]: CURRENT, [CLIENT]: {}, ...meta } } },
  Object.fromEntries(Object.entries({ "MCP-Protocol-Version": CURRENT, "Mcp-Method": method, ...(params.name ? { "Mcp-Name": params.name } : {}), ...headers }).filter(([, value]) => value !== null)),
);
const legacy = (method, params, headers) => send({ jsonrpc: "2.0", id: "a", method, params }, headers);

test("bieżąca wersja: serwer się przedstawia, wymienia narzędzia i wykonuje je bez żadnej sesji", async () => {
  const hello = await modern("server/discover");
  assert.equal(hello.status, 200); assert.equal(hello.body.id, 7);
  const { result } = hello.body;
  assert.deepEqual([result.resultType, result.supportedVersions, result.capabilities, result.cacheScope, result.instructions], ["complete", [CURRENT], { tools: {} }, "public", "Najpierw pytaj."]); assert.ok(result.ttlMs > 0); assert.deepEqual(result._meta[SERVER], server.info);
  const list = (await modern("tools/list")).body.result;
  assert.deepEqual(list.tools.map(tool => tool.name), ["echo", "psuje"]); assert.equal(list.resultType, "complete"); assert.ok(list.ttlMs > 0); assert.ok(!("run" in list.tools[0])); assert.deepEqual(list.tools[0].inputSchema, { type: "object" });
  const done = (await modern("tools/call", { name: "echo", arguments: { co: "raz" } })).body.result;
  assert.deepEqual([done.resultType, done.content, done.isError], ["complete", [{ type: "text", text: "echo raz" }], false]); assert.ok(!("ttlMs" in done));
});

test("bieżąca wersja: nagłówki muszą zgadzać się z treścią", async () => {
  const cases = [
    [{ headers: { "MCP-Protocol-Version": null } }, 400, -32020], [{ headers: { "MCP-Protocol-Version": "2025-11-25" } }, 400, -32020], [{ headers: { "Mcp-Method": null } }, 400, -32020], [{ headers: { "Mcp-Method": "tools/list" } }, 400, -32020],
    [{ headers: { "Mcp-Name": null } }, 400, -32020], [{ headers: { "Mcp-Name": "psuje" } }, 400, -32020], [{ meta: { [CLIENT]: undefined } }, 400, -32602], [{ meta: { [VERSION]: undefined } }, 400, -32602],
  ];
  calls.length = 0;
  for (const [change, status, code] of cases) { const answer = await modern("tools/call", { name: "echo", arguments: { co: "x" } }, change); assert.deepEqual([answer.status, answer.body.error?.code, answer.body.id], [status, code, 7], JSON.stringify(change)); }
  assert.equal(calls.length, 0, "odrzucone żądanie niczego nie uruchamia");
  assert.equal((await modern("tools/call", { name: "echo", arguments: { co: "x" } }, { headers: { "Mcp-Name": `=?base64?${Buffer.from("echo").toString("base64")}?=` } })).status, 200, "nazwa zakodowana w nagłówku");
});

test("nieznana wersja dostaje listę tych, które rozumiemy", async () => {
  const future = await modern("tools/list", {}, { headers: { "MCP-Protocol-Version": "2030-01-01" }, meta: { [VERSION]: "2030-01-01" } });
  assert.deepEqual([future.status, future.body.error.code, future.body.error.data], [400, -32022, { supported: [CURRENT, ...LEGACY], requested: "2030-01-01" }]);
  assert.equal((await legacy("tools/list", {}, { "MCP-Protocol-Version": "1999-01-01" })).body.error.code, -32022);
});

test("starsze programy: powitanie, lista i wywołanie bez nowych pól", async () => {
  for (const version of LEGACY) assert.equal((await legacy("initialize", { protocolVersion: version, capabilities: {} })).body.result.protocolVersion, version);
  const hello = (await legacy("initialize", { protocolVersion: "2024-01-01" })).body.result;
  assert.deepEqual([hello.protocolVersion, hello.capabilities, hello.serverInfo, hello.instructions], [LEGACY[0], { tools: {} }, server.info, "Najpierw pytaj."]); assert.ok(!("resultType" in hello) && !("_meta" in hello));
  assert.deepEqual(await send({ jsonrpc: "2.0", method: "notifications/initialized" }), { status: 202, body: null });
  assert.deepEqual((await legacy("ping")).body.result, {});
  for (const headers of [{}, { "MCP-Protocol-Version": "2025-06-18" }]) {
    assert.deepEqual(Object.keys((await legacy("tools/list", {}, headers)).body.result), ["tools"]);
    const done = (await legacy("tools/call", { name: "echo", arguments: { co: "dwa" } }, headers)).body; assert.equal(done.id, "a"); assert.deepEqual(done.result, { content: [{ type: "text", text: "echo dwa" }], isError: false });
  }
});

test("nieznana metoda i narzędzie: nowszy klient widzi kod HTTP, starszy sam błąd", async () => {
  assert.deepEqual([(await modern("resources/list")).status, (await modern("resources/list")).body.error.code], [404, -32601]); assert.deepEqual([(await modern("ping")).status, (await legacy("server/discover")).body.error.code], [404, -32601]);
  assert.deepEqual([(await legacy("resources/list")).status, (await legacy("resources/list")).body.error.code], [200, -32601]);
  assert.deepEqual([(await modern("tools/call", { name: "inne" })).status, (await legacy("tools/call", { name: "inne" })).body.error.code], [400, -32602]);
});

test("zepsute i nietypowe żądania nie psują serwera", async () => {
  const cases = [["{nie json", -32700], ["[]", -32600], [[{ jsonrpc: "2.0", id: 1, method: "ping" }], -32600], ["null", -32600], ["\"tekst\"", -32600], [{ id: 1, method: "ping" }, -32600], [{ jsonrpc: "2.0", id: 1 }, -32600], [{ jsonrpc: "2.0", id: null, method: "ping" }, -32600], [{ jsonrpc: "2.0", id: {}, method: "ping" }, -32600], [{ jsonrpc: "2.0", id: 1, method: "tools/list", params: [1] }, -32602]];
  for (const [message, code] of cases) { const answer = await send(message); assert.deepEqual([answer.status, answer.body.error.code], [400, code], JSON.stringify(message)); }
  assert.deepEqual(await send({ jsonrpc: "2.0", id: 1, result: {} }), { status: 202, body: null }, "odpowiedź na nasze pytanie, którego nie było");
  assert.deepEqual((await legacy("tools/call", { name: "echo", arguments: "tekst" })).body.result.content[0].text, "echo undefined");
});

test("błąd w narzędziu: klient dostaje zdanie, a nie szczegóły serwera", async t => {
  const log = t.mock.method(console, "error", () => {}), answer = await legacy("tools/call", { name: "psuje", arguments: { telefon: "600100200" } });
  assert.equal(answer.status, 200); assert.equal(answer.body.result.isError, true); assert.doesNotMatch(JSON.stringify(answer.body), /sekret/);
  assert.equal(log.mock.callCount(), 1); assert.doesNotMatch(JSON.stringify(log.mock.calls[0].arguments), /sekret|600100200/, "dane klienta nie trafiają do logów");
  assert.equal((await modern("tools/call", { name: "echo", arguments: { co: "zle" } })).body.result.isError, true);
});
