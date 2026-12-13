import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const isAndroidMock = vi.hoisted(() => vi.fn(() => false));
vi.mock("@/lib/native", () => ({ isAndroid: isAndroidMock, Onda: {} }));
vi.mock("@/components/AudioSearchButton", () => ({
  default: ({ onRecognized }: { onRecognized: (q: string) => void }) => (
    <button type="button" aria-label="Buscar por audio" onClick={() => onRecognized("cuesta abajo")} />
  ),
}));

import SearchAutocomplete from "./SearchAutocomplete";

const actEnvironment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

/**
 * La barra de Buscar ya NO tiene panel propio de sugerencias: mientras se
 * escribe, SearchView muestra las sugerencias (estilo Spotify) y los
 * resultados completos solo aparecen al CONFIRMAR con Enter o la lupa.
 */
describe("SearchAutocomplete (barra con confirmación)", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    isAndroidMock.mockReturnValue(false);
    actEnvironment.IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    actEnvironment.IS_REACT_ACT_ENVIRONMENT = false;
    vi.clearAllMocks();
  });

  it("escribir solo notifica onQueryChange y no abre ningún panel propio", async () => {
    const onQueryChange = vi.fn();
    const onSubmit = vi.fn();
    await act(async () => {
      root.render(<SearchAutocomplete query="mai" onQueryChange={onQueryChange} onSubmit={onSubmit} />);
    });

    const input = container.querySelector<HTMLInputElement>("input[role='searchbox']");
    expect(input).not.toBeNull();
    expect(input?.getAttribute("enterkeyhint")).toBe("search");
    await act(async () => {
      const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setValue.call(input, "mais");
      input!.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(onQueryChange).toHaveBeenCalledWith("mais");
    expect(onSubmit).not.toHaveBeenCalled();
    expect(container.querySelector('[role="listbox"]')).toBeNull();
  });

  it("Enter (lupa del teclado) confirma la búsqueda con el texto recortado", async () => {
    const onSubmit = vi.fn();
    await act(async () => {
      root.render(<SearchAutocomplete query="  cuesta abajo " onQueryChange={vi.fn()} onSubmit={onSubmit} />);
    });

    const input = container.querySelector<HTMLInputElement>("input[role='searchbox']")!;
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(onSubmit).toHaveBeenCalledWith("cuesta abajo");
  });

  it("con el texto vacío, Enter no confirma nada", async () => {
    const onSubmit = vi.fn();
    await act(async () => {
      root.render(<SearchAutocomplete query="   " onQueryChange={vi.fn()} onSubmit={onSubmit} />);
    });
    const input = container.querySelector<HTMLInputElement>("input[role='searchbox']")!;
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("el reconocimiento por audio confirma la búsqueda directamente", async () => {
    const onQueryChange = vi.fn();
    const onSubmit = vi.fn();
    await act(async () => {
      root.render(<SearchAutocomplete query="" onQueryChange={onQueryChange} onSubmit={onSubmit} />);
    });
    const micButton = container.querySelector<HTMLButtonElement>("button[aria-label='Buscar por audio']")!;
    await act(async () => micButton.click());
    expect(onQueryChange).toHaveBeenCalledWith("cuesta abajo");
    expect(onSubmit).toHaveBeenCalledWith("cuesta abajo");
  });

  it("el botón «✕» limpia la consulta", async () => {
    const onQueryChange = vi.fn();
    await act(async () => {
      root.render(<SearchAutocomplete query="morat" onQueryChange={onQueryChange} />);
    });
    const clear = container.querySelector<HTMLButtonElement>("button[aria-label='Borrar búsqueda']")!;
    await act(async () => clear.click());
    expect(onQueryChange).toHaveBeenCalledWith("");
  });
});
