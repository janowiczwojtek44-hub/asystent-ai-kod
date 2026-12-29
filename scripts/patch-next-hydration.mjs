// Next.js 15 ma wbudowanego Reacta 19.2, który potrafi zgubić miejsce na stronie przy pierwszym wczytaniu.
// Gdy kawałek w środku elementu jeszcze się pobiera, React zaczyna ten element od nowa, ale nie cofa wskaźnika,
// zgłasza błąd 418 i buduje całą stronę drugi raz. React 19.3 to naprawił, a do linii 15 poprawka nie trafiła.
// Skrypt wstawia dokładnie tamten fragment przed budowaniem. Po przejściu na nowszy Next.js można go usunąć.
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const BEFORE = `    case 5:
      resetHooksOnUnwind(next);
    default:
      unwindInterruptedWork(current, next),`;

const AFTER = `    case 5:
      resetHooksOnUnwind(next);
      var fiber = next;
      fiber === hydrationParentFiber &&
        (isHydrating
          ? (popToNextHostParent(fiber),
            5 === fiber.tag &&
              null != fiber.stateNode &&
              (nextHydratableInstance = fiber.stateNode))
          : (popToNextHostParent(fiber), (isHydrating = !0)));
    default:
      unwindInterruptedWork(current, next),`;

/** Zwraca poprawiony kod i stan: "patched", "ready" (poprawka już jest) albo "unknown" (inny Next.js, nic nie zmieniamy). */
export function patchHydration(source) {
  const code = source.replaceAll("\r\n", "\n");
  if (code.includes("fiber === hydrationParentFiber &&\n        (isHydrating")) return { state: "ready", code: source };
  return code.split(BEFORE).length === 2 ? { state: "patched", code: code.replace(BEFORE, () => AFTER) } : { state: "unknown", code: source };
}

export const reactFile = () => createRequire(import.meta.url).resolve("next/dist/compiled/react-dom/cjs/react-dom-client.production.js");

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const file = reactFile(), { state, code } = patchHydration(readFileSync(file, "utf8"));
  if (state === "patched") {
    writeFileSync(file, code);
    // Pamięć podręczna budowania rozpoznaje biblioteki po wersji, więc sama nie zauważyłaby zmiany.
    if (existsSync(".next/cache")) rmSync(".next/cache", { recursive: true, force: true });
    console.log("React w Next.js: dodano poprawkę pierwszego wczytania.");
  } else if (state === "unknown") console.warn("React w Next.js ma inny kod niż oczekiwany. Sprawdź, czy scripts/patch-next-hydration.mjs jest jeszcze potrzebny.");
}
