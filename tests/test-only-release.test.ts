import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// En Windows, git puede dejar los archivos con CRLF: se normaliza para comparar varias líneas.
const workflow = readFileSync(".github/workflows/android.yml", "utf8").replace(/\r\n/g, "\n");

describe("[apk-test] publica solo ONDA Test", () => {
  it("la Release de pruebas no lleva el manifiesto ni el APK de la app oficial", () => {
    expect(workflow).toMatch(/contains\(github\.event\.head_commit\.message, '\[apk-test\]'\)/);
    expect(workflow).toMatch(/TEST_ONLY: \$\{\{[^}]*'\[apk-test\]'[^}]*!contains\([^}]*'\[apk\]'\)/);
    expect(workflow).toMatch(/if \[ "\$TEST_ONLY" = "true" \]; then\n\s+rm -f update-feed\/update-stable\.json "update-feed\/ONDA-\$CODE\.apk"/);
  });

  it("las novedades no muestran la marca", () => {
    expect(workflow.match(/\\\[apk\\\(-test\\\)\\\{0,1\\\}\\\]/g)?.length).toBe(2);
  });
});
