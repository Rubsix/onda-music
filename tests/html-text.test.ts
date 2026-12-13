import { describe, expect, it } from "vitest";
import { htmlDescriptionText } from "@/lib/html-text";
describe("metadatos sin HTML ejecutable en el shell nativo", () => {
  it("conserva texto, Unicode y separaciones", () => {
    expect(htmlDescriptionText('<b>Música</b> &amp; amigos<br>Hola &#x1f3b5;')).toBe("Música & amigos\nHola 🎵");
  });
  it("elimina scripts, estilos y atributos de eventos", () => {
    expect(htmlDescriptionText('<script>stealSession()</script><style>body{display:none}</style><img src=x onerror="stealSession()"><b onclick="bad()">Mi lista</b>')).toBe("Mi lista");
  });
  it("quita enlaces javascript sin perder el título", () => {
    expect(htmlDescriptionText('<a href="javascript:bad()">Texto</a>')).toBe("Texto");
  });
  it("decodifica entidades a texto que debe renderizarse como JSX escapado", () => {
    expect(htmlDescriptionText('&lt;no-html&gt; &#99999999;')).toBe("<no-html> �");
  });
});
