import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createSnake, keyDir, placeFood, step, stepInterval, swipeDir, turn, type SnakeState } from "@/lib/snake";

const fixed = (value: number) => () => value;

describe("culebrita de la playlist", () => {
  it("avanza, come portadas y crece con la canción comida detrás de la cabeza", () => {
    let s = createSnake(10, 10, 5, fixed(0));
    const head = s.body[0];
    s = { ...s, food: { x: head.x + 1, y: head.y }, foodTrack: 3 };
    const r = step(s, 5, fixed(0));
    expect(r.ate).toBe(3);
    expect(r.state.score).toBe(1);
    expect(r.state.body).toHaveLength(4);
    expect(r.state.eaten).toEqual([3]);
    expect(r.state.foodTrack).not.toBe(3);
  });

  it("no deja darse la vuelta y encola hasta dos giros", () => {
    let s = createSnake(10, 10, 5, fixed(0));
    expect(turn(s, "left")).toBe(s);
    s = turn(turn(s, "up"), "left");
    expect(s.queued).toEqual(["up", "left"]);
    expect(turn(s, "down").queued).toHaveLength(2);
  });

  it("termina al chocar con el borde o consigo misma", () => {
    const s: SnakeState = { ...createSnake(5, 5, 3, fixed(0)), body: [{ x: 4, y: 2 }, { x: 3, y: 2 }, { x: 2, y: 2 }], food: { x: 0, y: 0 } };
    expect(step(s, 3).state.over).toBe(true);
    const loop: SnakeState = {
      ...s, dir: "up", food: { x: 0, y: 0 },
      body: [{ x: 2, y: 2 }, { x: 2, y: 1 }, { x: 3, y: 1 }, { x: 3, y: 2 }, { x: 3, y: 3 }, { x: 2, y: 3 }],
    };
    expect(step(turn(loop, "right"), 3).state.over).toBe(true);
  });

  it("perseguir la propia cola no es choque", () => {
    const s: SnakeState = {
      ...createSnake(5, 5, 3, fixed(0)), dir: "left", food: { x: 4, y: 4 },
      body: [{ x: 2, y: 1 }, { x: 2, y: 2 }, { x: 1, y: 2 }, { x: 1, y: 1 }],
    };
    expect(step(s, 3).state.over).toBe(false);
  });

  it("coloca la comida en una celda libre y acelera con la puntuación", () => {
    expect(placeFood([{ x: 0, y: 0 }], 2, 1, fixed(0))).toEqual({ x: 1, y: 0 });
    expect(placeFood([{ x: 0, y: 0 }, { x: 1, y: 0 }], 2, 1, fixed(0))).toBeNull();
    expect(stepInterval(0)).toBeGreaterThan(stepInterval(10));
    expect(stepInterval(1000)).toBe(75);
  });

  it("traduce deslizamientos y teclas", () => {
    expect(swipeDir(40, 5)).toBe("right");
    expect(swipeDir(-3, -50)).toBe("up");
    expect(swipeDir(5, 5)).toBeNull();
    expect(keyDir("ArrowDown")).toBe("down");
    expect(keyDir("a")).toBe("left");
  });

  it("se abre desde el menú de la playlist", () => {
    const view = readFileSync("src/components/views/PlaylistView.tsx", "utf8");
    expect(view).toContain('id: "snake", label: "Jugar a la culebrita"');
    expect(view).toContain("<SnakeGame");
    // Al comer una portada suena esa canción (y la playlist sigue desde ahí).
    expect(view).toContain("onEat={(track) => {");
    expect(view).toContain("if (at >= 0) playFrom(tracks, at);");
    expect(readFileSync("src/components/SnakeGame.tsx", "utf8")).toContain("if (eatenTrack) onEatRef.current(eatenTrack);");
  });
});
