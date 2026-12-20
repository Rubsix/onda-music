import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/native", () => ({ isAndroid: () => true }));

import { handleAndroidBack } from "./useAndroidBack";
import { useDismiss } from "./useDismiss";

const actEnvironment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

function Layer({ active = true, onDismiss, priority }: { active?: boolean; onDismiss: () => void; priority?: number }) {
  useDismiss(active, onDismiss, priority);
  return null;
}

function escape(init: KeyboardEventInit = {}): KeyboardEvent {
  const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, ...init });
  document.body.dispatchEvent(event);
  return event;
}

describe("useDismiss", () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    actEnvironment.IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it("Atrás y Escape cierran la ventana", () => {
    const close = vi.fn();
    act(() => root.render(<Layer onDismiss={close} />));
    expect(handleAndroidBack()).toBe(true);
    expect(escape().defaultPrevented).toBe(true);
    expect(close).toHaveBeenCalledTimes(2);
  });

  it("cerrada no intercepta nada", () => {
    const close = vi.fn();
    act(() => root.render(<Layer onDismiss={close} />));
    act(() => root.render(<Layer active={false} onDismiss={close} />));
    expect(handleAndroidBack()).toBe(false);
    expect(escape().defaultPrevented).toBe(false);
    expect(close).not.toHaveBeenCalled();
  });

  it("con dos abiertas, Escape solo cierra la de encima y no llega a la pantalla de debajo", () => {
    const below = vi.fn(), above = vi.fn(), page = vi.fn();
    document.addEventListener("keydown", page);
    act(() => root.render(<><Layer key="a" onDismiss={below} /></>));
    act(() => root.render(<><Layer key="a" onDismiss={below} /><Layer key="b" onDismiss={above} /></>));
    escape();
    expect([below.mock.calls.length, above.mock.calls.length]).toEqual([0, 1]);
    act(() => root.render(<><Layer key="a" onDismiss={below} /></>));
    escape();
    expect([below.mock.calls.length, above.mock.calls.length]).toEqual([1, 1]);
    expect(page).not.toHaveBeenCalled();
    document.removeEventListener("keydown", page);
  });

  it("usa siempre la última función y respeta la escritura con IME", () => {
    const first = vi.fn(), second = vi.fn();
    act(() => root.render(<Layer onDismiss={first} />));
    act(() => root.render(<Layer onDismiss={second} />));
    escape({ isComposing: true });
    expect(second).not.toHaveBeenCalled();
    escape();
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });
});
