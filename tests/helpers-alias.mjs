// Pozwala testom czytać prawdziwe moduły TypeScript z aliasem "@/". Node sam usuwa z nich typy.
import { registerHooks } from "node:module";
import { existsSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, resolve } from "node:path";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "src");
const find = base => [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`].find(path => /\.(mjs|ts|tsx|js|json)$/.test(path) && existsSync(path));

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "server-only") return { url: "data:text/javascript,", shortCircuit: true };
    if (/^next\/(headers|server|navigation|cache)$/.test(specifier)) return next(`${specifier}.js`, context);
    if (!specifier.startsWith("@/")) return next(specifier, context);
    const path = find(resolve(root, specifier.slice(2)));
    return path ? { url: pathToFileURL(path).href, format: path.endsWith(".ts") ? "module-typescript" : undefined, shortCircuit: true } : next(specifier, context);
  },
});

/** Podmienia moduł na czas testu: `stub("@/lib/ai/provider", "export const …")`. Wywołaj przed importem kodu, który go używa. */
export function stub(specifier, source) {
  const url = `data:text/javascript,${encodeURIComponent(source)}`;
  registerHooks({ resolve: (name, context, next) => name === specifier ? { url, shortCircuit: true } : next(name, context) });
}
