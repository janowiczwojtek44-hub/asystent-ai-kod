import test from "node:test";
import assert from "node:assert/strict";
import { hostReach, isPublicAddress, isPublicName } from "../src/lib/net/public-address.mjs";
import { requirePublicMailHost, validateMailHost, verifyImapLogin } from "../src/lib/integrations/mail-protocols.mjs";
import { isFetchableUrl } from "../src/lib/company/web-page.mjs";

const missing = code => async () => { throw Object.assign(new Error("dns"), { code }); };
const dns = (v4, v6 = []) => ({ resolve4: Array.isArray(v4) ? async () => v4 : v4, resolve6: Array.isArray(v6) ? async () => v6 : v6 });

test("adresy z sieci wewnętrznych i zarezerwowanych nie są publiczne", () => {
  for (const ip of ["127.0.0.1", "127.255.0.9", "0.0.0.0", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "100.127.255.255", "192.0.0.170", "198.18.0.1", "198.19.255.255", "224.0.0.1", "240.0.0.1", "255.255.255.255",
    "::1", "::", "::ffff:127.0.0.1", "::ffff:8.8.8.8", "fe80::1", "fc00::1", "fd12:3456::1", "ff02::1", "64:ff9b::7f00:1", "2001::1", "2001:0:4136:e378::1", "2001:db8::1", "2002:7f00:1::1", "3fff:1::1", "", null, "firma.pl", "1.2.3", "999.1.1.1"]) assert.equal(isPublicAddress(ip), false, String(ip));
  for (const ip of ["8.8.8.8", "104.20.23.154", "172.15.0.1", "172.32.0.1", "100.63.255.255", "100.128.0.1", "192.167.1.1", "198.17.0.1", "198.20.0.1", "223.255.255.255", "2606:4700:10::ac42:93f3", "2a00:1450:4025:c03::6d", "2001:4860:4860::8888", "2001:67c:2e8::1"]) assert.equal(isPublicAddress(ip), true, ip);
});

test("nazwa, która prowadzi do wnętrza sieci, nie przechodzi", async () => {
  assert.equal(isPublicName("127.0.0.1.nip.io"), true, "po samej nazwie tego nie widać");
  assert.equal(await hostReach("127.0.0.1.nip.io", dns(["127.0.0.1"], missing("ENOTFOUND"))), "private");
  assert.equal(await hostReach("localtest.example.pl", dns(missing("ENODATA"), ["::1"])), "private");
  assert.equal(await hostReach("dwa-adresy.pl", dns(["8.8.8.8", "10.0.0.5"])), "private", "wystarczy jeden zły adres");
  assert.equal(await hostReach("firma.pl", dns(["8.8.8.8"], ["::1"])), "private");
  assert.equal(await hostReach("firma.pl", dns(["alias.firma.pl", "8.8.8.8"], missing("ENOTFOUND"))), "public", "nazwy z aliasów pomijamy");
  assert.equal(await hostReach("firma.pl", dns(["8.8.8.8"], missing("ESERVFAIL"))), "public");
  assert.equal(await hostReach("nie-ma.pl", dns(missing("ENOTFOUND"), missing("ENODATA"))), "missing");
  assert.equal(await hostReach("firma.pl", dns(missing("ESERVFAIL"), missing("ENOTFOUND"))), "unknown", "bez odpowiedzi DNS nie zgadujemy");
  assert.equal(await hostReach("firma.pl", { ...dns(() => new Promise(() => {}), missing("ENOTFOUND")), timeoutMs: 20 }), "unknown");
  for (const host of ["localhost", "serwer.local", "10.0.0.1", "nas.lan", "a.localhost", "router.home.arpa"]) assert.equal(await hostReach(host, dns(["8.8.8.8"])), "private", host);
});

test("strony i serwery poczty mają tę samą zasadę", async () => {
  for (const host of ["localhost", "nas.lan", "serwer.home", "a.localhost", "10.0.0.1", "db.internal"]) { assert.equal(isFetchableUrl(`https://${host}/`), false, host); assert.equal(validateMailHost(host, 993), false, host); }
  assert.equal(validateMailHost("poczta.firma.pl", 993), true); assert.equal(validateMailHost("poczta.firma.pl", 25), false);
  const reach = answer => async () => answer;
  await requirePublicMailHost("poczta.firma.pl", reach("public"));
  await assert.rejects(requirePublicMailHost("127.0.0.1.nip.io", reach("private")), error => error.code === "invalid_host" && error.outcome === "permanent");
  for (const answer of ["missing", "unknown"]) await assert.rejects(requirePublicMailHost("poczta.firma.pl", reach(answer)), error => error.code === "connect_failed" && error.outcome === "retryable", "chwilowy brak DNS nie odłącza skrzynki");
  await requirePublicMailHost("imap.wp.pl", async () => { throw new Error("znanego serwera nie sprawdzamy"); });
});

test("nazwa wewnętrzna zatrzymuje logowanie przed połączeniem", async () => {
  await assert.rejects(verifyImapLogin({ host: "serwer.lan", user: "a", password: "b", connect: () => { throw new Error("nie wolno się łączyć"); } }), error => error.code === "invalid_host");
});
