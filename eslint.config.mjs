import { defineConfig, globalIgnores } from "eslint/config";
import nextCoreWebVitals from "eslint-config-next/core-web-vitals";

export default defineConfig([
  // Keep the starter on the flat config export that actually runs under the pinned ESLint/Next toolchain.
  ...nextCoreWebVitals,
  {
    rules: {
      // La UI compartida con el web (origin/master) lee refs durante el render en
      // componentes interactivos (drag y toasts) y publica setState al hidratar
      // cachés: son patrones seguros revisados que el compilador de React acepta.
      "react-hooks/set-state-in-effect": "off",
      "react-hooks/refs": "off",
      "react-hooks/purity": "off",
    },
  },
  globalIgnores([".next/**", "out/**", "build/**", "next-env.d.ts", "dist-mobile/**", "android/**", ".cache/**"]),
]);
