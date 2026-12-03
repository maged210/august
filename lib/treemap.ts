// SQUARIFIED TREEMAP — lays weighted boxes into a rectangle so each box's area
// matches its share and the boxes stay close to square (Bruls, Huizing & van
// Wijk's squarify). PURE: no DOM. Used by the heat map.

export type Rect = { x: number; y: number; w: number; h: number };
export type Placed<T> = Rect & { item: T };

function worst(row: number[], side: number): number {
  const s = row.reduce((a, b) => a + b, 0);
  if (s <= 0 || side <= 0) return Infinity;
  const max = Math.max(...row);
  const min = Math.min(...row);
  return Math.max((side * side * max) / (s * s), (s * s) / (side * side * min));
}

/** PURE. Places `items` (weights > 0, any order) into `box`. Items with no
 *  weight are dropped. Areas are exact; boxes fill the rectangle. */
export function squarify<T>(items: ReadonlyArray<{ weight: number; item: T }>, box: Rect): Placed<T>[] {
  const list = items.filter((i) => i.weight > 0 && Number.isFinite(i.weight)).sort((a, b) => b.weight - a.weight);
  const total = list.reduce((a, b) => a + b.weight, 0);
  if (!list.length || box.w <= 0 || box.h <= 0) return [];
  const scale = (box.w * box.h) / total;
  const areas = list.map((i) => i.weight * scale);
  const out: Placed<T>[] = [];
  let r = { ...box };
  let i = 0;
  while (i < areas.length) {
    const side = Math.min(r.w, r.h);
    const row: number[] = [areas[i]];
    let j = i + 1;
    while (j < areas.length && worst([...row, areas[j]], side) <= worst(row, side)) {
      row.push(areas[j]);
      j++;
    }
    const sum = row.reduce((a, b) => a + b, 0);
    if (r.w >= r.h) {
      // a column on the left
      const cw = sum / r.h;
      let y = r.y;
      row.forEach((a, k) => {
        const h = a / cw;
        out.push({ x: r.x, y, w: cw, h, item: list[i + k].item });
        y += h;
      });
      r = { x: r.x + cw, y: r.y, w: r.w - cw, h: r.h };
    } else {
      // a row on top
      const rh = sum / r.w;
      let x = r.x;
      row.forEach((a, k) => {
        const w = a / rh;
        out.push({ x, y: r.y, w, h: rh, item: list[i + k].item });
        x += w;
      });
      r = { x: r.x, y: r.y + rh, w: r.w, h: r.h - rh };
    }
    i = j;
  }
  return out;
}
