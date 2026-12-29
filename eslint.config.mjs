import { FlatCompat } from "@eslint/eslintrc";
import path from "node:path";
import { fileURLToPath } from "node:url";

const compat = new FlatCompat({ baseDirectory: path.dirname(fileURLToPath(import.meta.url)) });
const config = [
  { ignores: [".next/**", "node_modules/**", "out/**", "build/**", "next-env.d.ts"] },
  ...compat.extends("next/core-web-vitals", "next/typescript"),
  // Zdjęcia mają już gotowe rozmiary albo są podglądem pliku z urządzenia, więc optymalizator Next.js nie ma tu nic do zrobienia.
  { rules: { "@next/next/no-img-element": "off" } },
];
export default config;
