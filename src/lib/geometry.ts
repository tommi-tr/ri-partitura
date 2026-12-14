import type { Offset, Rect } from "../types";

export function normRect(r: number[]): Rect {
  const [a, b, c, d] = r;
  return [Math.min(a, c), Math.min(b, d), Math.max(a, c), Math.max(b, d)];
}

/** Trasforma un punto dalla pagina vecchia alla pagina nuova (stessa posizione relativa + spostamento). */
export function mapPoint(
  x: number,
  y: number,
  oldView: Rect,
  newView: Rect,
  off: Offset = { dx: 0, dy: 0 },
): [number, number] {
  const sx = (newView[2] - newView[0]) / (oldView[2] - oldView[0] || 1);
  const sy = (newView[3] - newView[1]) / (oldView[3] - oldView[1] || 1);
  return [newView[0] + (x - oldView[0]) * sx + off.dx, newView[1] + (y - oldView[1]) * sy + off.dy];
}

export function mapRect(r: Rect, oldView: Rect, newView: Rect, off?: Offset): Rect {
  const [x1, y1] = mapPoint(r[0], r[1], oldView, newView, off);
  const [x2, y2] = mapPoint(r[2], r[3], oldView, newView, off);
  return normRect([x1, y1, x2, y2]);
}

export function rectsTouch(a: Rect, b: Rect, pad = 0): boolean {
  return a[0] - pad <= b[2] && b[0] - pad <= a[2] && a[1] - pad <= b[3] && b[1] - pad <= a[3];
}

export function unionRect(rs: Rect[]): Rect {
  return rs.reduce<Rect>(
    (u, r) => [Math.min(u[0], r[0]), Math.min(u[1], r[1]), Math.max(u[2], r[2]), Math.max(u[3], r[3])],
    [Infinity, Infinity, -Infinity, -Infinity],
  );
}

/** Raggruppa rettangoli vicini (union-find). Restituisce l'indice di gruppo per ciascuno. */
export function clusterRects(rects: Rect[], pad: number): number[] {
  const parent = rects.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < rects.length; i++) {
    for (let j = i + 1; j < rects.length; j++) {
      if (rectsTouch(rects[i], rects[j], pad)) parent[find(i)] = find(j);
    }
  }
  const ids = new Map<number, number>();
  return rects.map((_, i) => {
    const r = find(i);
    if (!ids.has(r)) ids.set(r, ids.size);
    return ids.get(r)!;
  });
}
