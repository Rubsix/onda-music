import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  sessionMode: "sp_dc" as "sp_dc" | "profile",
  playlists: [
    {
      id: "local-rock",
      name: "Rock de siempre",
      description: "",
      image: "https://example.com/rock.jpg",
      tracks: [],
      createdAt: "2026-01-01T00:00:00.000Z",
      spotifyId: "spotify-rock",
    },
  ],
}));

vi.mock("@/lib/offline", () => ({ useOfflineIndex: () => [] }));
vi.mock("@/lib/session-client", () => ({
  getClientSession: () => ({ userId: "test-user" }),
  subscribeClientSession: () => () => {},
  useClientSession: () => ({ userId: "test-user", mode: mocks.sessionMode }),
}));
vi.mock("@/lib/taste-profile", () => ({ getTasteScopeId: () => "test-user" }));
vi.mock("@/lib/api", () => ({ sp: vi.fn(), spAllFast: vi.fn(async () => []) }));
vi.mock("swr", () => ({ default: () => ({ data: [] }) }));
vi.mock("@/lib/toast", () => ({ toast: vi.fn() }));
vi.mock("@/components/Login", () => ({ SpotifyLogo: () => <svg aria-hidden="true" /> }));
vi.mock("@/components/ui", () => ({
  Chip: ({ children, onClick }: { children: React.ReactNode; onClick: () => void }) => (
    <button type="button" onClick={onClick}>{children}</button>
  ),
  Cover: ({ alt, src }: { alt: string; src: string | null }) => (
    <span role="img" aria-label={alt} data-src={src ?? ""} />
  ),
}));
vi.mock("@/hooks/useLocalPlaylists", () => ({
  getLocalPlaylistById: () => null,
  restorePlaylist: vi.fn(),
  useLocalPlaylists: () => ({
    playlists: mocks.playlists,
    createPlaylist: vi.fn(async () => "new-playlist"),
    addTrackToPlaylist: vi.fn(),
    updatePlaylist: vi.fn(),
    deletePlaylist: vi.fn(),
  }),
  useTrash: () => ({ trash: [] }),
}));

import Sidebar, { clampLibraryHeight, LIBRARY_HEIGHT_STORAGE_KEY, LIBRARY_MIN_HEIGHT } from "./Sidebar";

const actEnvironment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

describe("collapsible sidebar", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    mocks.sessionMode = "sp_dc";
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

  it("opens the notifications view from the sidebar", async () => {
    const onNavigate = vi.fn();
    await act(async () => {
      root.render(<Sidebar view={{ type: "home" }} onNavigate={onNavigate} />);
    });

    await act(async () => {
      container.querySelector<HTMLButtonElement>('button[aria-label="Notificaciones"]')?.click();
    });

    expect(onNavigate).toHaveBeenCalledWith({ type: "notifications" });
  });

  it("explica que el perfil público no da acceso a playlists privadas", async () => {
    mocks.sessionMode = "profile";
    await act(async () => {
      root.render(<Sidebar view={{ type: "home" }} onNavigate={vi.fn()} />);
    });

    expect(container.textContent).toContain("conexión completa de Spotify");
  });

  it("collapses playlist rows to covers and restores names when expanded", async () => {
    await act(async () => {
      root.render(<Sidebar view={{ type: "home" }} onNavigate={vi.fn()} />);
    });

    expect(container.textContent).toContain("Rock de siempre");
    await act(async () => {
      container.querySelector<HTMLButtonElement>('button[aria-label="Contraer menú lateral"]')?.click();
    });

    expect(container.querySelector('[role="img"][aria-label="Rock de siempre"]')).not.toBeNull();
    expect(container.textContent).not.toContain("Rock de siempre");
    expect(container.querySelector('button[aria-label="Expandir menú lateral"]')).not.toBeNull();

    await act(async () => {
      container.querySelector<HTMLButtonElement>('button[aria-label="Expandir menú lateral"]')?.click();
    });
    expect(container.textContent).toContain("Rock de siempre");
  });
});

describe("clampLibraryHeight", () => {
  it("respeta el mínimo y el máximo", () => {
    expect(clampLibraryHeight(10, 800)).toBe(LIBRARY_MIN_HEIGHT);
    expect(clampLibraryHeight(5000, 800)).toBe(800);
    expect(clampLibraryHeight(400.6, 800)).toBe(401);
  });
});

describe("resizable Tu biblioteca", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    actEnvironment.IS_REACT_ACT_ENVIRONMENT = true;
    localStorage.clear();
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

  const renderSidebar = async () => {
    await act(async () => {
      root.render(<Sidebar view={{ type: "home" }} onNavigate={vi.fn()} />);
    });
    return {
      handle: container.querySelector<HTMLElement>('[data-testid="library-resize-handle"]'),
      panel: container.querySelector<HTMLElement>('[data-testid="library-panel"]'),
    };
  };

  const key = async (el: HTMLElement, init: KeyboardEventInit) => {
    await act(async () => {
      el.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));
    });
  };

  const pointer = async (el: HTMLElement, type: string, clientY: number) => {
    await act(async () => {
      const Ctor = (window as unknown as { PointerEvent?: typeof MouseEvent }).PointerEvent ?? MouseEvent;
      const event = new Ctor(type, { bubbles: true, cancelable: true, clientY, button: 0 });
      if ((event as unknown as { pointerId?: number }).pointerId === undefined) {
        Object.defineProperty(event, "pointerId", { value: 1 });
      }
      if ((event as unknown as { pointerType?: string }).pointerType === undefined) {
        Object.defineProperty(event, "pointerType", { value: "mouse" });
      }
      el.dispatchEvent(event);
    });
  };

  it("muestra un tirador accesible y la sección empieza en automático", async () => {
    const { handle, panel } = await renderSidebar();
    expect(handle).not.toBeNull();
    expect(handle?.getAttribute("role")).toBe("separator");
    expect(handle?.getAttribute("aria-label")).toBe("Ajustar tamaño de Tu biblioteca");
    expect(handle?.getAttribute("aria-orientation")).toBe("horizontal");
    expect(handle?.tabIndex).toBe(0);
    expect(panel?.style.height).toBe("");
    expect(localStorage.getItem(LIBRARY_HEIGHT_STORAGE_KEY)).toBeNull();
  });

  it("ajusta el alto con el teclado y lo guarda en localStorage", async () => {
    const { handle, panel } = await renderSidebar();
    expect(handle).not.toBeNull();

    // En jsdom offsetHeight es 0, así que la base es el mínimo (160).
    await key(handle!, { key: "ArrowUp" });
    expect(panel?.style.height).toBe("176px");
    expect(localStorage.getItem(LIBRARY_HEIGHT_STORAGE_KEY)).toBe("176");

    await key(handle!, { key: "ArrowUp" });
    expect(panel?.style.height).toBe("192px");

    await key(handle!, { key: "ArrowDown" });
    expect(panel?.style.height).toBe("176px");

    await key(handle!, { key: "ArrowUp", shiftKey: true });
    expect(panel?.style.height).toBe("216px");

    await key(handle!, { key: "Home" });
    expect(panel?.style.height).toBe(`${LIBRARY_MIN_HEIGHT}px`);

    await key(handle!, { key: "End" });
    expect(panel?.style.height).toBe("1200px");

    await key(handle!, { key: "ArrowDown" });
    expect(panel?.style.height).toBe("1184px");
    expect(localStorage.getItem(LIBRARY_HEIGHT_STORAGE_KEY)).toBe("1184");
  });

  it("se ancla al fondo del sidebar para crecer hacia arriba", async () => {
    const { handle, panel } = await renderSidebar();
    // En automático ocupa el espacio restante normalmente.
    expect(panel?.className).toContain("flex-1");
    expect(panel?.className).not.toContain("absolute");

    await key(handle!, { key: "ArrowUp" });
    // Con alto fijo queda anclado al fondo: crece hacia arriba, no desborda.
    expect(panel?.className).toContain("absolute");
    expect(panel?.className).toContain("bottom-0");
    expect(panel?.className).toContain("flex-none");
    expect(panel?.className).not.toContain("mt-auto");
  });

  it("doble clic restablece el alto automático", async () => {
    const { handle, panel } = await renderSidebar();
    await key(handle!, { key: "ArrowUp" });
    expect(panel?.style.height).toBe("176px");

    await act(async () => {
      handle!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true }));
    });
    expect(panel?.style.height).toBe("");
    expect(localStorage.getItem(LIBRARY_HEIGHT_STORAGE_KEY)).toBeNull();
  });

  it("arrastra el tirador para agrandar (hacia arriba) y achicar (hacia abajo)", async () => {
    const { handle, panel } = await renderSidebar();
    expect(handle).not.toBeNull();

    await pointer(handle!, "pointerdown", 500);
    await pointer(handle!, "pointermove", 400);
    expect(panel?.style.height).toBe("260px");
    await pointer(handle!, "pointerup", 400);
    expect(localStorage.getItem(LIBRARY_HEIGHT_STORAGE_KEY)).toBe("260");

    await pointer(handle!, "pointerdown", 400);
    await pointer(handle!, "pointermove", 500);
    expect(panel?.style.height).toBe("160px");
    await pointer(handle!, "pointerup", 500);
    expect(localStorage.getItem(LIBRARY_HEIGHT_STORAGE_KEY)).toBe("160");
  });

  it("respeta el alto guardado al montar de nuevo", async () => {
    localStorage.setItem(LIBRARY_HEIGHT_STORAGE_KEY, "320");
    const { panel } = await renderSidebar();
    expect(panel?.style.height).toBe("320px");
  });

  /* jsdom no calcula layout: simulamos un sidebar de 800px con el menú
     ocupando los primeros 400px. */
  const stubLayout = () => {
    const clientHeight = vi
      .spyOn(HTMLElement.prototype, "clientHeight", "get")
      .mockImplementation(function (this: HTMLElement) {
        return this.tagName === "ASIDE" ? 800 : 0;
      });
    const rect = vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      const isNav = this.tagName === "DIV" && this.querySelector('button[aria-label="Inicio"]') != null;
      const bottom = this.tagName === "ASIDE" ? 800 : isNav ? 400 : 0;
      return { bottom, top: 0, height: bottom, left: 0, right: 0, width: 0, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
    });
    return () => {
      clientHeight.mockRestore();
      rect.mockRestore();
    };
  };

  it("permite subir por encima del menú (modo cajón) y ofrece restablecer", async () => {
    const restore = stubLayout();
    try {
      const { handle, panel } = await renderSidebar();
      // Tope = todo el sidebar (800) menos el gap superior (8).
      expect(handle?.getAttribute("aria-valuemax")).toBe("792");
      expect(container.querySelector('[data-testid="library-covers-nav"]')).toBeNull();

      await key(handle!, { key: "End" });
      expect(panel?.style.height).toBe("792px");
      // 792px supera el espacio bajo el menú (392px): modo cajón activo.
      const notice = container.querySelector<HTMLElement>('[data-testid="library-covers-nav"]');
      expect(notice).not.toBeNull();
      expect(notice?.textContent).toContain("La biblioteca cubre el menú");
      expect(panel?.className).toContain("z-20");
      expect(panel?.className).toContain("shadow-");

      // Mientras no llegue al menú, no hay aviso.
      await key(handle!, { key: "Home" });
      expect(container.querySelector('[data-testid="library-covers-nav"]')).toBeNull();

      await key(handle!, { key: "End" });
      // Botón «Restablecer»: vuelve al alto automático.
      await act(async () => {
        container
          .querySelector<HTMLElement>('[data-testid="library-covers-nav"]')
          ?.querySelector<HTMLButtonElement>("button")
          ?.click();
      });
      expect(panel?.style.height).toBe("");
      expect(container.querySelector('[data-testid="library-covers-nav"]')).toBeNull();
      expect(localStorage.getItem(LIBRARY_HEIGHT_STORAGE_KEY)).toBeNull();
    } finally {
      restore();
    }
  });

  it("Esc cierra el modo cajón", async () => {
    const restore = stubLayout();
    try {
      const { handle, panel } = await renderSidebar();
      await key(handle!, { key: "End" });
      expect(panel?.style.height).toBe("792px");

      await act(async () => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      });
      expect(panel?.style.height).toBe("");
      expect(container.querySelector('[data-testid="library-covers-nav"]')).toBeNull();
    } finally {
      restore();
    }
  });
});
