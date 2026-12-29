import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const sql = readFileSync(new URL("../supabase/migrations/0083_package_delete_after_expiry.sql", import.meta.url), "utf8");
const route = readFileSync(new URL("../src/app/api/admin/packages/route.ts", import.meta.url), "utf8");

test("a package is blocked only while someone holds it or it has payments", () => {
  assert.match(sql, /a\.ends_at is null or a\.ends_at>now\(\)/);
  assert.match(sql, /errcode='55000'/);
  assert.match(sql, /system_admin_payments where package_id=target_package_id[\s\S]*errcode='55006'/);
});

test("expired history is written to the admin audit before it is removed", () => {
  const audit = sql.indexOf("insert into public.system_admin_audit");
  assert.ok(sql.indexOf("jsonb_agg(to_jsonb(a)") < sql.indexOf("delete from public.system_admin_package_assignments"));
  assert.match(sql.slice(audit), /expired_assignments/);
});

test("deleting a package keeps the record that a company already used its free trial", () => {
  assert.match(sql, /alter column assignment_id drop not null/);
  assert.match(sql, /on delete set null/);
});

test("the function stays callable only by the service role", () => {
  assert.match(sql, /revoke all on function public\.delete_system_admin_package\(uuid,uuid\) from public,anon,authenticated;/);
  assert.match(sql, /grant execute on function public\.delete_system_admin_package\(uuid,uuid\) to service_role;/);
});

test("the admin sees what blocks the deletion", () => {
  assert.match(route, /"55000"/);
  assert.match(route, /"55006"/);
  assert.match(route, /packageHoldersMessage\(/);
});

test("holder message names how many hold the package and until when", async () => {
  const { packageHoldersMessage } = await import("../src/lib/admin/package-messages.mjs");
  assert.equal(packageHoldersMessage('{"count": 1, "until": "2027-01-08T10:00:00+00:00"}'),
    "Pakiet ma teraz 1 aktywne przypisanie (do 08.01.2027). Odbierz go w zakładce Użytkownicy, a potem usuń.");
  assert.equal(packageHoldersMessage('{"count": 2, "until": null}'),
    "Pakiet ma teraz 2 aktywne przypisania (bezterminowo). Odbierz go w zakładce Użytkownicy, a potem usuń.");
  assert.equal(packageHoldersMessage('{"count": 5, "until": null}').startsWith("Pakiet ma teraz 5 aktywnych przypisań"), true);
  assert.equal(packageHoldersMessage("zepsute"), "Ktoś ma teraz ten pakiet. Odbierz go w zakładce Użytkownicy, a potem usuń.");
});
