/**
 * Culebrita de la playlist: la culebra se come las portadas de las canciones de
 * la playlist y cada portada comida se vuelve parte de su cuerpo. Lógica pura
 * (sin DOM) para poder probarla.
 */

export type SnakeDir = "up" | "down" | "left" | "right";
export interface Cell { x: number; y: number }

export interface SnakeState {
  cols: number;
  rows: number;
  /** Cabeza primero. */
  body: Cell[];
  dir: SnakeDir;
  /** Giros pedidos entre dos pasos (hasta 2, para giros rápidos en «U»). */
  queued: SnakeDir[];
  food: Cell;
  /** Índice de la canción cuya portada es la comida actual. */
  foodTrack: number;
  /** Canción de cada segmento del cuerpo después de la cabeza. */
  eaten: number[];
  score: number;
  over: boolean;
}

export type Rand = () => number;

const DELTA: Record<SnakeDir, Cell> = { up: { x: 0, y: -1 }, down: { x: 0, y: 1 }, left: { x: -1, y: 0 }, right: { x: 1, y: 0 } };
const OPPOSITE: Record<SnakeDir, SnakeDir> = { up: "down", down: "up", left: "right", right: "left" };

export const SNAKE_START_LENGTH = 3;

function pickTrack(trackCount: number, rand: Rand, avoid?: number): number {
  if (trackCount <= 1) return 0;
  const index = Math.floor(rand() * trackCount) % trackCount;
  return index === avoid ? (index + 1) % trackCount : index;
}

/** Celda libre al azar (null si el tablero está lleno: has ganado). */
export function placeFood(body: readonly Cell[], cols: number, rows: number, rand: Rand): Cell | null {
  const taken = new Set(body.map((c) => `${c.x},${c.y}`));
  const free: Cell[] = [];
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) if (!taken.has(`${x},${y}`)) free.push({ x, y });
  if (free.length === 0) return null;
  return free[Math.floor(rand() * free.length) % free.length];
}

export function createSnake(cols: number, rows: number, trackCount: number, rand: Rand = Math.random): SnakeState {
  const y = Math.floor(rows / 2);
  const headX = Math.floor(cols / 3);
  const body = Array.from({ length: SNAKE_START_LENGTH }, (_, i) => ({ x: headX - i, y }));
  return {
    cols,
    rows,
    body,
    dir: "right",
    queued: [],
    food: placeFood(body, cols, rows, rand) ?? { x: cols - 1, y },
    foodTrack: pickTrack(trackCount, rand),
    eaten: [],
    score: 0,
    over: false,
  };
}

/** Pide un giro. Se ignora darse la vuelta sobre sí misma o repetir la dirección. */
export function turn(state: SnakeState, dir: SnakeDir): SnakeState {
  if (state.over) return state;
  const last = state.queued[state.queued.length - 1] ?? state.dir;
  if (dir === last || dir === OPPOSITE[last] || state.queued.length >= 2) return state;
  return { ...state, queued: [...state.queued, dir] };
}

export interface StepResult { state: SnakeState; ate: number | null; won: boolean }

/** Avanza un paso. `ate` = índice de la canción comida en este paso. */
export function step(state: SnakeState, trackCount: number, rand: Rand = Math.random): StepResult {
  if (state.over) return { state, ate: null, won: false };
  const [nextDir, ...queued] = state.queued.length ? state.queued : [state.dir];
  const delta = DELTA[nextDir];
  const head = { x: state.body[0].x + delta.x, y: state.body[0].y + delta.y };
  const eats = head.x === state.food.x && head.y === state.food.y;
  // La cola se mueve en este paso (salvo al comer), así que perseguirla no es choque.
  const bodyToCheck = eats ? state.body : state.body.slice(0, -1);
  const hitWall = head.x < 0 || head.y < 0 || head.x >= state.cols || head.y >= state.rows;
  const hitSelf = bodyToCheck.some((c) => c.x === head.x && c.y === head.y);
  if (hitWall || hitSelf) return { state: { ...state, dir: nextDir, queued: [], over: true }, ate: null, won: false };

  if (!eats) return { state: { ...state, body: [head, ...state.body.slice(0, -1)], dir: nextDir, queued }, ate: null, won: false };

  // La portada comida queda justo detrás de la cabeza y viaja hacia la cola.
  const body = [head, ...state.body];
  let next: SnakeState = { ...state, body, dir: nextDir, queued, eaten: [state.foodTrack, ...state.eaten] };

  const food = placeFood(body, state.cols, state.rows, rand);
  next = { ...next, score: state.score + 1, foodTrack: pickTrack(trackCount, rand, state.foodTrack) };
  if (!food) return { state: { ...next, over: true }, ate: state.foodTrack, won: true };
  return { state: { ...next, food }, ate: state.foodTrack, won: false };
}

/** Milisegundos por paso: acelera con cada portada comida hasta un tope jugable. */
export function stepInterval(score: number): number {
  return Math.max(75, 170 - score * 5);
}

/** Dirección de un deslizamiento (null si fue un toque). */
export function swipeDir(dx: number, dy: number, threshold = 24): SnakeDir | null {
  if (Math.max(Math.abs(dx), Math.abs(dy)) < threshold) return null;
  return Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "right" : "left") : dy > 0 ? "down" : "up";
}

const KEYS: Record<string, SnakeDir> = {
  ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right",
  w: "up", s: "down", a: "left", d: "right", W: "up", S: "down", A: "left", D: "right",
};
export function keyDir(key: string): SnakeDir | null {
  return KEYS[key] ?? null;
}

const BEST_KEY = "onda.snake.best.v1";
export function readBestScore(playlistId: string): number {
  try {
    const all = JSON.parse(localStorage.getItem(BEST_KEY) ?? "{}") as Record<string, unknown>;
    const value = all[playlistId];
    return typeof value === "number" && Number.isFinite(value) ? value : 0;
  } catch {
    return 0;
  }
}
export function saveBestScore(playlistId: string, score: number): boolean {
  if (score <= readBestScore(playlistId)) return false;
  try {
    const all = JSON.parse(localStorage.getItem(BEST_KEY) ?? "{}") as Record<string, number>;
    all[playlistId] = score;
    localStorage.setItem(BEST_KEY, JSON.stringify(all));
  } catch { /* almacenamiento lleno */ }
  return true;
}
