import test from "node:test";
import assert from "node:assert/strict";
import { ORIGINS, channelOrigin, originOf, withOrigin } from "../src/lib/booking/origin.mjs";
import { moneyByChannel } from "../src/lib/stats/channels.mjs";

test("link do rezerwacji pamięta kanał, a nieznany kanał go nie psuje", () => {
  assert.equal(withOrigin("https://firma.pl/r/salon", channelOrigin("instagram_dm")), "https://firma.pl/r/salon?z=instagram");
  assert.equal(withOrigin("https://firma.pl/r/salon?a=1", "plakat"), "https://firma.pl/r/salon?a=1&z=plakat");
  assert.equal(withOrigin("https://firma.pl/r/salon", channelOrigin("tiktok")), "https://firma.pl/r/salon");
  assert.equal(withOrigin("", "instagram"), "");
  // Baza przyjmuje same małe litery, więc żadne źródło nie może się na tym wyłożyć.
  for (const origin of ORIGINS) assert.match(origin, /^[a-z]{2,20}$/);
});

test("źródło: znak z linku, potem poprzednia strona, na końcu aplikacja", () => {
  assert.equal(originOf({ search: "?z=plakat", referrer: "https://l.instagram.com/", agent: "Instagram 300" }), "plakat");
  assert.equal(originOf({ search: "?z=hakerzy", referrer: "https://l.facebook.com/l.php" }), "facebook");
  assert.equal(originOf({ referrer: "https://www.google.pl/" }), "google");
  assert.equal(originOf({ referrer: "https://www.google.co.uk/" }), "google");
  assert.equal(originOf({ referrer: "https://mail.google.com/" }), "email");
  assert.equal(originOf({ referrer: "https://poczta.onet.pl/" }), "email");
  assert.equal(originOf({ agent: "Mozilla/5.0 (iPhone) Instagram 340.0" }), "instagram");
  assert.equal(originOf({ agent: "Mozilla/5.0 (Linux; Android 15) [FB_IAB/Orca-Android;FBAV/480]" }), "facebook");
  // Podobna nazwa to nie ta strona, a zwykłe wejście zostaje bez źródła.
  assert.equal(originOf({ referrer: "https://notinstagram.com/" }), null);
  assert.equal(originOf({ referrer: "https://instagram.com.oszust.pl/" }), null);
  assert.equal(originOf({ referrer: "nie adres", agent: "Mozilla/5.0 Chrome/140" }), null);
  assert.equal(originOf(), null);
});

test("pieniądze według kanału: wiadomości i komentarze razem, nieznane źródła na końcu", () => {
  const rows = [{ channel: "manual", visits: 20, revenue_gr: 900000 }, { channel: "instagram_dm", visits: 2, revenue_gr: 30050 }, { channel: "instagram", visits: "3", revenue_gr: "40000" }, { channel: "instagram_comments", visits: 1, revenue_gr: 0 },
    { channel: "messenger", visits: 1, revenue_gr: 5000 }, { channel: "online", visits: 4, revenue_gr: 32000 }, { channel: "coś nowego", visits: 1, revenue_gr: 100 }];
  assert.deepEqual(moneyByChannel(rows), [
    { key: "instagram", label: "Instagram", brought: "przyniósł Ci", visits: 6, revenueGr: 70050, known: true },
    { key: "facebook", label: "Facebook", brought: "przyniósł Ci", visits: 1, revenueGr: 5000, known: true },
    { key: "manual", label: "Dodane ręcznie", brought: "", visits: 21, revenueGr: 900100, known: false },
    { key: "online", label: "Strona rezerwacji", brought: "", visits: 4, revenueGr: 32000, known: false },
  ]);
  assert.deepEqual(moneyByChannel(null), []);
  assert.deepEqual(moneyByChannel([{ channel: "constructor", visits: 1, revenue_gr: 1 }]).map(row => row.key), ["manual"]);
});
