import { execFileSync } from "node:child_process";

const output = process.platform === "win32"
  ? execFileSync(process.env.ComSpec || "cmd.exe", ["/d", "/s", "/c", "npx --no-install supabase status --output env"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })
  : execFileSync("npx", ["--no-install", "supabase", "status", "--output", "env"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
const status = Object.fromEntries([...output.matchAll(/^([A-Z0-9_]+)="(.*)"\s*$/gm)].map((match) => [match[1], match[2]]));
const supabaseUrl = status.API_URL || status.SUPABASE_URL;
const target = supabaseUrl ? new URL(supabaseUrl) : null;
if (!target || target.protocol !== "http:" || target.hostname !== "127.0.0.1" || target.port !== "54321") {
  throw new Error("Refusing HTTP integration tests: local Supabase is not the expected target.");
}
const publicKey = status.PUBLISHABLE_KEY || status.ANON_KEY;
const serviceKey = status.SECRET_KEY || status.SERVICE_ROLE_KEY;
if (!publicKey || !serviceKey) throw new Error("Local Supabase API keys are missing.");
process.env.NEXT_PUBLIC_SUPABASE_URL = supabaseUrl;
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = publicKey;
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = publicKey;
process.env.SUPABASE_SECRET_KEY = serviceKey;
process.env.LOCAL_APP_URL ||= "http://localhost:3010";
await import("./local-integration-http.mjs");
