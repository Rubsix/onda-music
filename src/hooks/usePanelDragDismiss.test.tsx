import { act, useRef, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { canStartPanelDrag, shouldDismissPanel, usePanelDragDismiss } from "@/hooks/usePanelDragDismiss";

function Panel({ onClose, scrollTop = 0 }: { onClose: () => void; scrollTop?: number }) {
  const panel = useRef<HTMLElement | null>(null);
  const scroll = useRef<HTMLDivElement | null>(null);
  const backdrop = useRef<HTMLDivElement | null>(null);
  usePanelDragDismiss(panel, scroll, backdrop, onClose);
  return (
    <>
      <div ref={backdrop} data-testid="backdrop" />
      <aside ref={panel} data-testid="panel">
        <div ref={(node) => { scroll.current = node; if (node) node.scrollTop = scrollTop; Object.defineProperty(node ?? {}, "scrollTop", { value: scrollTop, configurable: true }); }} data-testid="scroll">
          <p data-testid="content">Letra</p>
          <div role="slider" aria-valuenow={0} data-testid="seek" />
        </div>
      </aside>
    </>
  );
}

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function render(element: ReactElement) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => { root.render(element); });
  const getByTestId = (id: string) => host.querySelector(`[data-testid="${id}"]`) as HTMLElement;
  return { getByTestId, unmount: () => { act(() => root.unmount()); host.remove(); } };
}

function touch(target: Element, type: string, x: number, y: number, timeStamp: number) {
  const event = new Event(type, { bubbles: true, cancelable: true }) as Event & { touches: { clientX: number; clientY: number }[] };
  Object.defineProperty(event, "touches", { value: type === "touchend" ? [] : [{ clientX: x, clientY: y }] });
  Object.defineProperty(event, "timeStamp", { value: timeStamp });
  act(() => { target.dispatchEvent(event); });
  return event;
}

function drag(target: Element, fromY: number, toY: number, ms: number) {
  touch(target, "touchstart", 100, fromY, 0);
  const steps = 6;
  let last: Event | null = null;
  for (let i = 1; i <= steps; i++) last = touch(target, "touchmove", 100, fromY + ((toY - fromY) * i) / steps, (ms * i) / steps);
  touch(target, "touchend", 100, toY, ms);
  return last!;
}

describe("arrastrar el reproductor hacia abajo", () => {
  it("decide cerrar por distancia o por velocidad", () => {
    expect(shouldDismissPanel(200, 0.1, 800)).toBe(true);
    expect(shouldDismissPanel(60, 0.1, 800)).toBe(false);
    expect(shouldDismissPanel(60, 1.2, 800)).toBe(true);
    expect(shouldDismissPanel(-80, 2, 800)).toBe(false);
  });

  it("el panel sigue al dedo y se cierra al soltar lejos", () => {
    vi.useFakeTimers();
    const onClose = vi.fn();
    const { getByTestId } = render(<Panel onClose={onClose} />);
    const content = getByTestId("content");
    touch(content, "touchstart", 100, 100, 0);
    const move = touch(content, "touchmove", 100, 180, 100);
    expect(move.defaultPrevented).toBe(true);
    // El panel se mueve en el siguiente cuadro de pantalla (uno por cuadro, no por evento).
    vi.advanceTimersByTime(20);
    expect(getByTestId("panel").style.transform).toContain("80px");
    touch(content, "touchmove", 100, 400, 600);
    touch(content, "touchend", 100, 400, 600);
    act(() => { vi.advanceTimersByTime(250); });
    expect(onClose).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it("vuelve a su sitio si se suelta cerca", () => {
    const onClose = vi.fn();
    const { getByTestId } = render(<Panel onClose={onClose} />);
    drag(getByTestId("content"), 100, 140, 800);
    expect(onClose).not.toHaveBeenCalled();
    expect(getByTestId("panel").style.transform).toBe("");
  });

  it("no roba el gesto si la lista no está arriba, en la barra de tiempo, hacia arriba o de lado", () => {
    const onClose = vi.fn();
    const scrolled = render(<Panel onClose={onClose} scrollTop={300} />);
    expect(drag(scrolled.getByTestId("content"), 100, 500, 200).defaultPrevented).toBe(false);
    scrolled.unmount();
    const { getByTestId } = render(<Panel onClose={onClose} />);
    expect(drag(getByTestId("seek"), 100, 500, 200).defaultPrevented).toBe(false);
    expect(drag(getByTestId("content"), 400, 100, 200).defaultPrevented).toBe(false);
    touch(getByTestId("content"), "touchstart", 100, 100, 0);
    expect(touch(getByTestId("content"), "touchmove", 220, 130, 50).defaultPrevented).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
    expect(canStartPanelDrag(document.createElement("input"))).toBe(false);
  });
});

describe("canales del panel de la cuenta y del arrastre", () => {
  it("están en ONDA Test y nunca en la web", async () => {
    const { PLAYER_DRAG_CHANNELS } = await import("@/hooks/usePanelDragDismiss");
    const { ACCOUNT_DRAWER_CHANNELS } = await import("@/components/AccountDrawer");
    for (const channels of [PLAYER_DRAG_CHANNELS, ACCOUNT_DRAWER_CHANNELS]) {
      expect(channels).toContain("android-test");
      expect(channels).not.toContain("web");
    }
  });
});
