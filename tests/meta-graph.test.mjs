import test from "node:test";
import assert from "node:assert/strict";
import { exchangeMetaAuthorizationCode, getMetaGrantedPermissions, getMetaIdentity, listMetaPages, metaPagePublicMetadata, MetaGraphError, publishMetaPagePhoto, publishMetaPageText, publishInstagramPhoto, revokeMetaPermissions } from "../src/lib/integrations/meta-graph.mjs";

const userToken = "x".repeat(80);

test("Meta Page discovery paginates with a trusted host and keeps Page tokens out of public metadata", async () => {
  const requests = [];
  const fetchImpl = async (url, init) => {
    requests.push({ url: new URL(url), init });
    if (requests.length === 1) return Response.json({
      data: [{ id: "123", name: "Firma", access_token: "page-secret-123456789012345", tasks: ["CREATE_CONTENT"], instagram_business_account: { id: "456", username: "firma" } }],
      paging: { next: "https://attacker.invalid/?access_token=stolen", cursors: { after: "cursor-1" } },
    });
    return Response.json({ data: [{ id: "789", name: "Druga", access_token: "page-secret-987654321012345", tasks: [] }] });
  };

  const pages = await listMetaPages(userToken, { fetchImpl });
  assert.equal(pages.length, 2);
  assert.equal(requests[0].url.hostname, "graph.facebook.com");
  assert.equal(requests[1].url.hostname, "graph.facebook.com");
  assert.equal(requests[1].url.searchParams.get("after"), "cursor-1");
  assert.equal(requests[0].init.headers.authorization, `Bearer ${userToken}`);
  assert.equal("accessToken" in metaPagePublicMetadata(pages[0]), false);
  assert.equal(JSON.stringify(metaPagePublicMetadata(pages[0])).includes("page-secret"), false);
});

test("Facebook Page publishing sends only the approved text to the Page feed", async () => {
  let sent;
  const result = await publishMetaPageText({ pageId: "123", pageAccessToken: "p".repeat(40), message: "  Aktualności  " }, {
    version: "v27.0",
    fetchImpl: async (url, init) => {
      sent = { url: new URL(url), init, body: new URLSearchParams(init.body) };
      return Response.json({ id: "123_456" });
    },
  });
  assert.deepEqual(result, { id: "123_456" });
  assert.equal(sent.url.pathname, "/v27.0/123/feed");
  assert.equal(sent.init.method, "POST");
  assert.equal(sent.init.headers.authorization, `Bearer ${"p".repeat(40)}`);
  assert.equal(sent.body.get("message"), "Aktualności");
});

test("Facebook Page photo publishing uses the authenticated photo endpoint", async () => {
  let request;
  const result = await publishMetaPagePhoto({ pageId: "123", pageAccessToken: "p".repeat(40), imageUrl: "https://storage.example/signed.jpg", caption: "Nowość" }, {
    fetchImpl: async (url, init) => { request = { url: new URL(url), init, body: new URLSearchParams(init.body) }; return Response.json({ id: "123_photo" }); },
  });
  assert.deepEqual(result, { id: "123_photo" });
  assert.equal(request.url.pathname, "/v27.0/123/photos");
  assert.equal(request.body.get("url"), "https://storage.example/signed.jpg");
  assert.equal(request.body.get("caption"), "Nowość");
});

test("Instagram publishing waits for image processing before the final publish request", async () => {
  const requests = [];
  const result = await publishInstagramPhoto({ instagramAccountId: "456", pageAccessToken: "p".repeat(40), imageUrl: "https://storage.example/signed.jpg", caption: "Opis" }, {
    fetchImpl: async (url, init) => {
      const parsed = new URL(url); requests.push({ url: parsed, init, body: init.body ? new URLSearchParams(init.body) : null });
      if (parsed.pathname.endsWith("/media")) return Response.json({ id: "67890" });
      if (parsed.pathname === "/v27.0/67890") return Response.json({ status_code: "FINISHED" });
      return Response.json({ id: "456789" });
    },
  });
  assert.deepEqual(result, { id: "456789" });
  assert.deepEqual(requests.map(item => item.url.pathname), ["/v27.0/456/media", "/v27.0/67890", "/v27.0/456/media_publish"]);
  assert.equal(requests[2].body.get("creation_id"), "67890");
});

test("Meta Graph failures distinguish reauthorization, retryable and unknown outcomes", async () => {
  for (const [response, expectedCode, expectedOutcome] of [
    [Response.json({ error: { code: 190 } }, { status: 401 }), "reauthorization_required", "permanent"],
    [Response.json({ error: { code: 4, is_transient: true } }, { status: 500 }), "provider_retryable_error", "retryable"],
    [Response.json({ error: { code: 2 } }, { status: 500 }), "provider_outcome_unknown", "unknown"],
  ]) {
    await assert.rejects(
      publishMetaPageText({ pageId: "123", pageAccessToken: "p".repeat(40), message: "Tekst" }, { fetchImpl: async () => response }),
      error => error instanceof MetaGraphError && error.code === expectedCode && error.outcome === expectedOutcome,
    );
  }
});

test("czego Meta nie zaczęła, wolno powtórzyć, a niepewnego posta nie publikujemy drugi raz", async () => {
  const post = fetchImpl => publishMetaPageText({ pageId: "123", pageAccessToken: "p".repeat(40), message: "Tekst" }, { fetchImpl });
  const lost = async () => { throw new TypeError("fetch failed"); }, answer = (body, status) => async () => Response.json(body, { status });
  await assert.rejects(post(lost), { outcome: "unknown" });
  await assert.rejects(post(answer({ error: { code: 1, is_transient: true } }, 500)), { outcome: "unknown" }, "przejściowy błąd serwera nie mówi, czy post powstał");
  await assert.rejects(post(answer({ error: { code: 2, is_transient: true } }, 400)), { outcome: "unknown" });
  for (const code of [4, 17, 32, 613, 80001]) await assert.rejects(post(answer({ error: { code, is_transient: true } }, 400)), { outcome: "retryable" }, `limit ${code}`);
  await assert.rejects(post(answer({ error: { code: 100 } }, 400)), { outcome: "permanent" });
  // Odczyt niczego nie zmienia.
  for (const fetchImpl of [lost, answer({}, 502), answer({ error: { code: 1, is_transient: true } }, 400)]) await assert.rejects(listMetaPages(userToken, { fetchImpl }), { outcome: "retryable" });
});

test("Instagram: dopóki nie doszło do publikacji, kłopot wolno powtórzyć", async () => {
  const publish = answers => { let call = 0; return publishInstagramPhoto({ instagramAccountId: "456", pageAccessToken: "p".repeat(40), imageUrl: "https://storage.example/signed.jpg", caption: "Opis" }, { sleep: async () => {}, wait: async () => {}, fetchImpl: async () => { const answer = answers[Math.min(call++, answers.length - 1)]; if (answer instanceof Error) throw answer; return Response.json(answer.body, { status: answer.status || 200 }); } }); };
  const created = { body: { id: "67890" } }, ready = { body: { status_code: "FINISHED" } }, broken = { body: { error: { code: 2 } }, status: 500 };
  for (const [name, answers] of [["zerwane połączenie przy przygotowaniu", [new TypeError("fetch failed")]], ["błąd serwera przy przygotowaniu", [broken]], ["dziwna odpowiedź", [{ body: {} }]], ["błąd przy sprawdzaniu", [created, broken]]]) await assert.rejects(publish(answers), { outcome: "retryable" }, name);
  await assert.rejects(publish([created, ready, new TypeError("fetch failed")]), { outcome: "unknown" }, "przy samej publikacji nie wiadomo");
  await assert.rejects(publish([{ body: { error: { code: 100 } }, status: 400 }]), { outcome: "permanent" }, "złe zdjęcie się nie poprawi");
});

test("Meta Graph rejects malformed IDs, unsupported version values and media-shaped posts", async () => {
  await assert.rejects(publishMetaPageText({ pageId: "1/attacker", pageAccessToken: "p".repeat(40), message: "Tekst" }), { code: "invalid_post" });
  await assert.rejects(publishMetaPageText({ pageId: "123", pageAccessToken: "p".repeat(40), message: "" }), { code: "invalid_post" });
  await assert.rejects(listMetaPages(userToken, { version: "v27.0?access_token=bad", fetchImpl: async () => Response.json({ data: [] }) }), { code: "configuration" });
});

test("Meta OAuth exchanges the code for a long-lived token without exposing credentials in errors", async () => {
  const requests = [];
  const result = await exchangeMetaAuthorizationCode({ code: "authorization-code", appId: "app-id", appSecret: "app-secret", redirectUri: "https://example.test/callback" }, {
    fetchImpl: async url => {
      const parsed = new URL(url);
      requests.push(parsed);
      return Response.json({ access_token: requests.length === 1 ? "short-lived-token" : "long-lived-token", expires_in: 5184000 });
    },
  });
  assert.equal(result.accessToken, "long-lived-token");
  assert.equal(requests[0].searchParams.get("code"), "authorization-code");
  assert.equal(requests[1].searchParams.get("grant_type"), "fb_exchange_token");
  assert.equal(requests[1].searchParams.get("fb_exchange_token"), "short-lived-token");
  assert.equal(requests.every(url => url.hostname === "graph.facebook.com"), true);
});

test("Meta identity and permission revocation use bearer tokens over the Graph API", async () => {
  const requests = [];
  const fetchImpl = async (url, init) => {
    requests.push({ url: new URL(url), init });
    return requests.length === 1 ? Response.json({ id: "12345", name: "Meta User" }) : Response.json({ success: true });
  };
  assert.deepEqual(await getMetaIdentity(userToken, { fetchImpl }), { id: "12345", name: "Meta User" });
  assert.equal(await revokeMetaPermissions(userToken, { fetchImpl }), true);
  assert.equal(requests[0].init.headers.authorization, `Bearer ${userToken}`);
  assert.equal(requests[1].init.method, "DELETE");
});

test("Meta permission check returns only explicitly granted scopes", async () => {
  const permissions = await getMetaGrantedPermissions(userToken, {
    fetchImpl: async () => Response.json({ data: [
      { permission: "pages_show_list", status: "granted" },
      { permission: "pages_manage_posts", status: "declined" },
      { permission: "pages_read_engagement", status: "granted" },
    ] }),
  });
  assert.deepEqual(permissions, ["pages_show_list", "pages_read_engagement"]);
});

test("Meta Page discovery falls back to business portfolio pages when me/accounts is empty", async () => {
  const { discoverMetaPages } = await import("../src/lib/integrations/meta-graph.mjs");
  const paths = [];
  const fetchImpl = async (url) => {
    const parsed = new URL(url);
    paths.push(parsed.pathname);
    if (parsed.pathname.endsWith("/me/accounts")) return Response.json({ data: [] });
    if (parsed.pathname.endsWith("/me/businesses")) return Response.json({ data: [{ id: "900", name: "Folwark" }] });
    if (parsed.pathname.endsWith("/900/owned_pages")) {
      assert.match(parsed.searchParams.get("fields"), /access_token/);
      assert.match(parsed.searchParams.get("fields"), /tasks/);
      return Response.json({ data: [{ id: "123", name: "Strona", access_token: "page-secret-123456789012345", tasks: ["MANAGE"], instagram_business_account: { id: "456", username: "strona" } }] });
    }
    if (parsed.pathname.endsWith("/900/client_pages")) return Response.json({ data: [{ id: "123", name: "Strona", access_token: "page-secret-123456789012345", tasks: ["MANAGE"] }] });
    return Response.json({ error: { code: 100 } }, { status: 400 });
  };
  const result = await discoverMetaPages(userToken, { fetchImpl });
  assert.equal(result.source, "business");
  assert.equal(result.pages.length, 1, "the same Page from two edges is listed once");
  assert.equal(result.pages[0].instagramAccount.username, "strona");
  assert.deepEqual(result.businessCount, 1);
  assert.ok(paths.some(path => path.endsWith("/me/accounts")));
});

test("Meta Page discovery keeps me/accounts pages and skips the business lookup", async () => {
  const { discoverMetaPages } = await import("../src/lib/integrations/meta-graph.mjs");
  const paths = [];
  const result = await discoverMetaPages(userToken, { fetchImpl: async (url) => {
    paths.push(new URL(url).pathname);
    return Response.json({ data: [{ id: "123", name: "Firma", access_token: "page-secret-123456789012345", tasks: ["CREATE_CONTENT"] }] });
  } });
  assert.equal(result.source, "accounts");
  assert.equal(result.pages.length, 1);
  assert.equal(paths.some(path => path.includes("businesses")), false);
});

test("Meta Page discovery survives a missing business_management permission", async () => {
  const { discoverMetaPages } = await import("../src/lib/integrations/meta-graph.mjs");
  const result = await discoverMetaPages(userToken, { fetchImpl: async (url) => {
    if (new URL(url).pathname.endsWith("/me/accounts")) return Response.json({ data: [] });
    return Response.json({ error: { code: 200, message: "Requires business_management" } }, { status: 403 });
  } });
  assert.equal(result.pages.length, 0);
  assert.equal(result.businessError, "permission_denied");
});

test("Meta Page discovery retries business pages without tasks when Meta rejects the field", async () => {
  const { discoverMetaPages } = await import("../src/lib/integrations/meta-graph.mjs");
  const result = await discoverMetaPages(userToken, { fetchImpl: async (url) => {
    const parsed = new URL(url);
    if (parsed.pathname.endsWith("/me/accounts")) return Response.json({ data: [] });
    if (parsed.pathname.endsWith("/me/businesses")) return Response.json({ data: [{ id: "900" }] });
    if (parsed.searchParams.get("fields").includes("tasks")) return Response.json({ error: { code: 100, message: "nonexisting field (tasks)" } }, { status: 400 });
    if (parsed.pathname.endsWith("/owned_pages")) return Response.json({ data: [{ id: "123", name: "Strona", access_token: "page-secret-123456789012345" }] });
    return Response.json({ data: [] });
  } });
  assert.equal(result.pages.length, 1);
  assert.deepEqual(result.pages[0].tasks, []);
});

test("publishing needs CREATE_CONTENT or full control (MANAGE) on the Page", async () => {
  const { canPublishToMetaPage } = await import("../src/lib/integrations/meta-graph.mjs");
  assert.equal(canPublishToMetaPage(["CREATE_CONTENT"]), true);
  assert.equal(canPublishToMetaPage(["MANAGE"]), true);
  assert.equal(canPublishToMetaPage(["MODERATE", "MESSAGING", "ANALYZE"]), false);
  assert.equal(canPublishToMetaPage(null), false);
});

test("Meta diagnostics read granular scopes with the app token and return no tokens", async () => {
  const { getMetaGranularScopes } = await import("../src/lib/integrations/meta-graph.mjs");
  let request;
  const result = await getMetaGranularScopes(userToken, { appId: "12345", appSecret: "s".repeat(32) }, { fetchImpl: async (url, init) => {
    request = { url: new URL(url), init };
    return Response.json({ data: { is_valid: true, type: "USER", expires_at: 0, granular_scopes: [{ scope: "pages_show_list", target_ids: ["123"] }, { scope: "business_management" }] } });
  } });
  assert.equal(request.url.pathname, "/v27.0/debug_token");
  assert.equal(request.init.headers.authorization, `Bearer 12345|${"s".repeat(32)}`);
  assert.deepEqual(result.granularScopes, [{ scope: "pages_show_list", targetIds: ["123"] }, { scope: "business_management", targetIds: [] }]);
  assert.equal(JSON.stringify(result).includes(userToken), false);
  assert.equal(JSON.stringify(result).includes("s".repeat(32)), false);
});
