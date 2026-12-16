import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const source = readFileSync("src/components/MobileUpdatePrompt.tsx", "utf8");

describe("aviso de actualización y novedades", () => {
  it("nunca es más alto que la pantalla y la lista se desplaza dentro", () => {
    expect(source.match(/max-h-\[min\([^\]]*100dvh[^\]]*\)\]/g)?.length).toBe(2);
    expect(source).toMatch(/data-release-notes className="[^"]*min-h-0[^"]*overflow-y-auto/);
  });

  it("muestra pocos cambios y se despliega el resto", () => {
    expect(source).toMatch(/RELEASE_NOTES_PREVIEW = 3/);
    expect(source).toMatch(/aria-expanded=\{expanded\}/);
    expect(source).toMatch(/Ver todas \(\$\{hidden\} más\)/);
  });
});
