import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isLinkPreview } from "../src/lib/link-preview.mjs";

test("pobranie podglądu linku to nie otwarcie oferty przez klienta", () => {
  for (const agent of [
    "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)", "WhatsApp/2.23.20.0 A", "TelegramBot (like TwitterBot)",
    "Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)", "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)", "Mozilla/5.0 (Windows NT 6.1; WOW64) SkypeUriPreview Preview/0.5", "", null,
  ]) assert.equal(isLinkPreview(agent), true, String(agent));
});

test("przeglądarka klienta liczy się jako otwarcie, także ta wbudowana w Messengera i Instagrama", () => {
  for (const agent of [
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
    "Mozilla/5.0 (Linux; Android 14; SM-S911B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36 [FB_IAB/Orca-Android;FBAV/480.0.0.0;]",
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/22B83 Instagram 354.0.0.20.93",
    "Mozilla/5.0 (Linux; Android 13; CUBOT P80) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Mobile Safari/537.36",
  ]) assert.equal(isLinkPreview(agent), false, agent);
});

test("strona oferty korzysta z tego rozróżnienia", () => {
  assert.match(readFileSync(new URL("../src/app/oferta/[token]/page.tsx", import.meta.url), "utf8"), /markOpened: !isLinkPreview\(/);
});
