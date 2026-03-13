import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Third-party skill scripts are CommonJS and not part of the app:
    ".agents/**",
  ]),
  {
    rules: {
      // react-hook-form and @tanstack/react-virtual are intentionally incompatible
      // with React Compiler (they return unstable function references by design).
      // All affected components are opted out of memoization implicitly — this
      // warning is expected noise for this stack.
      "react-hooks/incompatible-library": "off",
    },
  },
]);

export default eslintConfig;
