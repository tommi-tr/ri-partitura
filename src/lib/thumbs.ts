import { renderToWidth, type PDFDocumentProxy } from "./pdfjs";

const cache = new Map<string, Promise<string>>();
const ids = new WeakMap<object, number>();
let next = 1;
let queue: Promise<unknown> = Promise.resolve();

function id(doc: object) {
  if (!ids.has(doc)) ids.set(doc, next++);
  return ids.get(doc)!;
}

/** Miniatura di una pagina (URL immagine), generate una alla volta. */
export function getThumb(doc: PDFDocumentProxy, index: number, width: number, annotations: boolean): Promise<string> {
  const key = `${id(doc)}:${index}:${width}:${annotations ? 1 : 0}`;
  let hit = cache.get(key);
  if (!hit) {
    hit = queue.then(async () => {
      const page = await doc.getPage(index + 1);
      const c = await renderToWidth(page, width, annotations);
      const blob = await new Promise<Blob | null>((r) => c.toBlob(r, "image/jpeg", 0.85));
      return blob ? URL.createObjectURL(blob) : "";
    });
    queue = hit.catch(() => undefined);
    cache.set(key, hit);
  }
  return hit;
}

export function clearThumbs() {
  for (const p of cache.values()) p.then((u) => URL.revokeObjectURL(u)).catch(() => undefined);
  cache.clear();
}
