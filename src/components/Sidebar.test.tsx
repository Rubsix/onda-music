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

import Sidebar from "./Sidebar";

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
