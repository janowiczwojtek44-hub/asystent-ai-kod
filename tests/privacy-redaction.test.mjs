import test from "node:test";
import assert from "node:assert/strict";
import { redactPersonalData, restorePersonalData, senderDisplayName } from "../src/lib/privacy/redact.mjs";

test("redacts personal data before AI and restores it after", () => {
  const name = senderDisplayName("Jan Kowalski <jan.k@gmail.com>");
  assert.equal(name, "Jan Kowalski");
  const input = "Tu Jan Kowalski, tel. 601 234 567, mail jan.k@gmail.com, PESEL 90010112345, konto 61 1090 1014 0000 0712 1981 2874, karta 4111 1111 1111 1111, ul. Długa 5/3, 66-340 Przytoczna. Wizyta 12.05 o 15:30, 120 zł.";
  const { text, map } = redactPersonalData(input, { names: [name] });
  for (const secret of ["Kowalski", "601 234 567", "jan.k@gmail.com", "90010112345", "1090 1014", "4111", "Długa 5/3", "66-340"]) assert.ok(!text.includes(secret), secret);
  for (const kept of ["12.05", "15:30", "120 zł", "Przytoczna"]) assert.ok(text.includes(kept), kept);
  assert.equal(restorePersonalData(text, map), input);
});

test("does not restore tokens it did not issue", () => {
  const { map } = redactPersonalData("tel 601 234 567");
  assert.equal(restorePersonalData("[TELEFON_1] [EMAIL_9]", map), "601 234 567 [EMAIL_9]");
});

test("ignores non-name senders", () => {
  assert.equal(senderDisplayName("info@firma.pl"), "");
});
