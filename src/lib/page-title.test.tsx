import { act, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getPageTitle, setPageTitle, useCollapsingTitle } from "./page-title";

const actEnvironment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

type Callback = (entries: Partial<IntersectionObserverEntry>[]) => void;
let observers: { callback: Callback; disconnected: boolean }[] = [];

class FakeIntersectionObserver {
  private record: { callback: Callback; disconnected: boolean };
  constructor(callback: Callback) {
    this.record = { callback, disconnected: false };
    observers.push(this.record);
  }
  observe() {}
  disconnect() {
    this.record.disconnected = true;
  }
}

function Header({ title }: { title: string }) {
  const ref = useRef<HTMLHeadingElement | null>(null);
  useCollapsingTitle(ref, title, "#2a4bcb");
  return <h1 ref={ref}>{title}</h1>;
}

function fire(entry: { isIntersecting: boolean; bottom: number }) {
  const live = observers.filter((o) => !o.disconnected);
  act(() => {
    live.at(-1)!.callback([
      {
        isIntersecting: entry.isIntersecting,
        boundingClientRect: { bottom: entry.bottom } as DOMRectReadOnly,
        rootBounds: { top: 72 } as DOMRectReadOnly,
      },
    ]);
  });
}

describe("título que sube a la barra de arriba al bajar", () => {
  let container: HTMLDivElement;
  let root: Root;
  const original = globalThis.IntersectionObserver;

  beforeEach(() => {
    actEnvironment.IS_REACT_ACT_ENVIRONMENT = true;
    observers = [];
    setPageTitle(null);
    (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver = FakeIntersectionObserver;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver = original;
  });

  it("aparece cuando el título grande pasa por encima de la barra y se va al volver", () => {
    act(() => root.render(<Header title="Tus me gusta" />));
    expect(getPageTitle()).toBeNull();
    fire({ isIntersecting: false, bottom: 40 });
    expect(getPageTitle()).toMatchObject({ title: "Tus me gusta", color: "#2a4bcb" });
    fire({ isIntersecting: true, bottom: 300 });
    expect(getPageTitle()).toBeNull();
  });

  it("debajo de la pantalla (aún no visible) no cuenta como «arriba»", () => {
    act(() => root.render(<Header title="Mi lista" />));
    fire({ isIntersecting: false, bottom: 2000 });
    expect(getPageTitle()).toBeNull();
  });

  it("al salir de la vista se limpia, sin borrar el título de otra vista", () => {
    act(() => root.render(<Header title="Mi lista" />));
    fire({ isIntersecting: false, bottom: 10 });
    expect(getPageTitle()?.title).toBe("Mi lista");
    act(() => root.render(<div />));
    expect(getPageTitle()).toBeNull();

    // Si otra vista ya puso el suyo, desmontar esta no lo quita.
    act(() => root.render(<Header title="Primera" />));
    setPageTitle({ title: "De otra vista", owner: -1 });
    act(() => root.render(<div />));
    expect(getPageTitle()?.title).toBe("De otra vista");
  });
});
