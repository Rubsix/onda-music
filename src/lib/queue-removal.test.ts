import { describe, expect, it } from "vitest";
import { removeKeysFromQueue } from "@/lib/queue-removal";

const q = (...keys: string[]) => keys.map((key) => ({ key }));
const keys = (list: { key: string }[]) => list.map((track) => track.key);

describe("removeKeysFromQueue", () => {
  it("quita las que siguen y la actual sigue sonando en su sitio", () => {
    const result = removeKeysFromQueue(q("a", "b", "c", "d"), 1, ["d"]);
    expect(keys(result.queue)).toEqual(["a", "b", "c"]);
    expect(result).toMatchObject({ index: 1, removed: 1, currentRemoved: false, ended: false });
  });

  it("al quitar canciones anteriores, la actual se corre hacia atrás", () => {
    const result = removeKeysFromQueue(q("a", "b", "c", "d"), 2, ["a", "b"]);
    expect(keys(result.queue)).toEqual(["c", "d"]);
    expect(result).toMatchObject({ index: 0, removed: 2, currentRemoved: false });
  });

  it("si se borra la que suena, pasa a la siguiente que quede", () => {
    const result = removeKeysFromQueue(q("a", "b", "c", "d"), 1, ["b", "c"]);
    expect(keys(result.queue)).toEqual(["a", "d"]);
    expect(result).toMatchObject({ index: 1, removed: 2, currentRemoved: true, ended: false });
  });

  it("quita todas las veces que aparece la canción", () => {
    const result = removeKeysFromQueue(q("a", "b", "a", "c", "a"), 1, new Set(["a"]));
    expect(keys(result.queue)).toEqual(["b", "c"]);
    expect(result).toMatchObject({ index: 0, removed: 3, currentRemoved: false });
  });

  it("si se borra la última que sonaba, la cola termina en la última que queda", () => {
    const result = removeKeysFromQueue(q("a", "b", "c"), 2, ["c"]);
    expect(keys(result.queue)).toEqual(["a", "b"]);
    expect(result).toMatchObject({ index: 1, currentRemoved: true, ended: true });
  });

  it("con repetir toda la cola vuelve a la primera", () => {
    const result = removeKeysFromQueue(q("a", "b", "c"), 2, ["c"], true);
    expect(result).toMatchObject({ index: 0, currentRemoved: true, ended: false });
  });

  it("si se borra todo, la cola queda vacía", () => {
    const result = removeKeysFromQueue(q("a", "b"), 0, ["a", "b"], true);
    expect(result.queue).toEqual([]);
    expect(result).toMatchObject({ index: 0, removed: 2, currentRemoved: true, ended: true });
  });

  it("sin coincidencias no cambia nada", () => {
    const queue = q("a", "b");
    const result = removeKeysFromQueue(queue, 1, ["z"]);
    expect(keys(result.queue)).toEqual(["a", "b"]);
    expect(result).toMatchObject({ index: 1, removed: 0, currentRemoved: false, ended: false });
    expect(removeKeysFromQueue([], 0, ["a"])).toMatchObject({ queue: [], index: 0, removed: 0 });
  });
});
