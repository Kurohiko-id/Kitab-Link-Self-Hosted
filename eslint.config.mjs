import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      // Kenapa dilarang: lihat komentar di app/login/page.tsx.
      "no-restricted-syntax": [
        "error",
        {
          selector: "CallExpression[callee.name='useActionState'] > CallExpression[callee.property.name='bind']",
          message: "Jangan .bind() server action di dalam useActionState. Bind di Server Component lalu kirim lewat prop, atau bungkus pakai fungsi biasa.",
        },
      ],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
