import { execFileSync, spawn } from "node:child_process";

const output = process.platform === "win32"
  ? execFileSync(process.env.ComSpec || "cmd.exe", ["/d", "/s", "/c", "npx --no-install supabase status --output env"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })
  : execFileSync("npx", ["--no-install", "supabase", "status", "--output", "env"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
const status = Object.fromEntries([...output.matchAll(/^([A-Z0-9_]+)="(.*)"\s*$/gm)].map((match) => [match[1], match[2]]));
const supabaseUrl = status.API_URL || status.SUPABASE_URL;
if (!supabaseUrl) throw new Error("Local Supabase API URL is missing.");
const target = new URL(supabaseUrl);
if (target.protocol !== "http:" || target.hostname !== "127.0.0.1" || target.port !== "54321") {
  throw new Error("Refusing HTTP integration tests: Supabase is not the expected local endpoint.");
}
const publicKey = status.PUBLISHABLE_KEY || status.ANON_KEY;
const serviceKey = status.SECRET_KEY || status.SERVICE_ROLE_KEY;
if (!publicKey || !serviceKey) throw new Error("Local Supabase API keys are missing.");

const env = {
  ...process.env,
  NEXT_PUBLIC_SUPABASE_URL: supabaseUrl,
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: publicKey,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: publicKey,
  SUPABASE_SECRET_KEY: serviceKey,
  AI_PROVIDER_API_BASE_URL: "http://127.0.0.1:41337",
  AI_GENERATION_ENABLED: "true",
  NEXT_PUBLIC_APP_URL: "http://localhost:3000",
  AI_PROVIDER_ENCRYPTION_ACTIVE_KEY_ID: "local-test-only",
  AI_PROVIDER_ENCRYPTION_KEYS: JSON.stringify({ "local-test-only": Buffer.alloc(32, 0x55).toString("base64") }),
  NODE_OPTIONS: "--import=./scripts/local-ai-provider-mock.mjs",
};
const port = Number(process.env.LOCAL_INTEGRATION_PORT || 3010);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error("LOCAL_INTEGRATION_PORT must be a valid unprivileged port.");
env.LOCAL_APP_URL = `http://localhost:${port}`;
const command = process.platform === "win32" ? "npm.cmd" : "npm";
const child = process.platform === "win32"
  ? spawn(process.env.ComSpec || "cmd.exe", ["/d", "/s", "/c", `npm run dev -- --port ${port}`], { cwd: process.cwd(), env, detached: true, stdio: "ignore", windowsHide: true })
  : spawn(command, ["run", "dev", "--", "--port", String(port)], { cwd: process.cwd(), env, detached: true, stdio: "ignore" });
let startupError = null;
child.once("error", (error) => startupError = error);
child.unref();
const readyUrl = `http://127.0.0.1:${port}/api/admin/ai`;
let ready = false;
for (let attempt = 0; attempt < 90; attempt++) {
  if (startupError || child.exitCode !== null) break;
  try {
    const response = await fetch(readyUrl, { signal: AbortSignal.timeout(1000), cache: "no-store" });
    if ([401, 403].includes(response.status)) { ready = true; break; }
  } catch { /* wait while the local dev server compiles */ }
  await new Promise(resolve => setTimeout(resolve, 1000));
}
if (!ready) {
  if (process.platform === "win32" && child.pid) {
    spawn(process.env.ComSpec || "cmd.exe", ["/d", "/s", "/c", `taskkill /PID ${child.pid} /T /F`], { stdio: "ignore", windowsHide: true });
  } else child.kill("SIGTERM");
  throw startupError || new Error("The local Next.js server did not become ready within 90 seconds.");
}
console.log(`Local-only Supabase guard passed; isolated Next.js server is ready at ${env.LOCAL_APP_URL} (PID ${child.pid}).`);
