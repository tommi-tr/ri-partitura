import type { Rect } from "../types";
import type { Project } from "./analyze";
import { buildSpriteDoc } from "./annotations";
import { normRect } from "./geometry";
import { closePdf, openPdf, renderPage, vpRect } from "./pdfjs";

export interface Sprite {
  url: string;
  /** Rettangolo (unità PDF, pagina vecchia) coperto dall'immagine */
  rect: Rect;
}

const SPRITE_SCALE = 2.5;
const cache = new Map<string, Promise<Record<string, Sprite>>>();

export function clearSprites() {
  for (const p of cache.values()) p.then((m) => Object.values(m).forEach((s) => URL.revokeObjectURL(s.url)));
  cache.clear();
}

async function canvasUrl(c: HTMLCanvasElement): Promise<string> {
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, "image/png"));
  return blob ? URL.createObjectURL(blob) : "";
}

/** Immagine trasparente di ogni appunto di una pagina vecchia, per mostrarli e spostarli nell'editor. */
export function getSprites(p: Project, oldIndex: number): Promise<Record<string, Sprite>> {
  const key = `${p.oldFile.name}:${p.oldFile.bytes.length}:${oldIndex}`;
  let hit = cache.get(key);
  if (!hit) {
    hit = build(p, oldIndex);
    cache.set(key, hit);
  }
  return hit;
}

async function build(p: Project, oldIndex: number): Promise<Record<string, Sprite>> {
  const out: Record<string, Sprite> = {};
  const items = p.items[oldIndex] ?? [];
  const annots = items.filter((i) => i.kind === "annot");
  if (annots.length) {
    const bytes = await buildSpriteDoc(p.oldLib, oldIndex, annots);
    const doc = await openPdf(bytes);
    for (let k = 0; k < annots.length; k++) {
      const it = annots[k];
      const page = await doc.getPage(k + 1);
      const vp = page.getViewport({ scale: SPRITE_SCALE });
      const r = vpRect(vp, it.rect);
      const pad = 4;
      const box: [number, number, number, number] = [
        Math.floor(r[0] - pad),
        Math.floor(r[1] - pad),
        Math.ceil(r[2] - r[0] + 2 * pad),
        Math.ceil(r[3] - r[1] + 2 * pad),
      ];
      // Limita la dimensione per appunti molto grandi
      if (box[2] * box[3] > 12_000_000) continue;
      const c = await renderPage(page, { scale: SPRITE_SCALE, annotations: true, transparent: true, crop: box });
      const a = vp.convertToPdfPoint(box[0], box[1]);
      const b = vp.convertToPdfPoint(box[0] + box[2], box[1] + box[3]);
      out[it.id] = { url: await canvasUrl(c), rect: normRect([a[0], a[1], b[0], b[1]]) };
    }
    await closePdf(doc);
  }
  for (const it of items) {
    if (it.kind === "ink" && it.png) {
      out[it.id] = {
        url: URL.createObjectURL(new Blob([it.png.slice()], { type: "image/png" })),
        rect: it.rect,
      };
    }
  }
  return out;
}
