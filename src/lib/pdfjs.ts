import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import workerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist/types/src/display/api";

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

export type { PDFDocumentProxy, PDFPageProxy };
export const AnnotationMode = pdfjs.AnnotationMode;

/** Indirizzo della cartella dell'app: funziona anche sotto una sottocartella (es. /ripartitura/). */
const base = new URL(import.meta.env.BASE_URL, window.location.href).href;

export async function openPdf(bytes: Uint8Array, password?: string): Promise<PDFDocumentProxy> {
  // pdf.js trasferisce il buffer al worker: gli passiamo una copia.
  const task = pdfjs.getDocument({
    data: bytes.slice(),
    password,
    cMapUrl: base + "pdfjs/cmaps/",
    cMapPacked: true,
    standardFontDataUrl: base + "pdfjs/standard_fonts/",
    wasmUrl: base + "pdfjs/wasm/",
    iccUrl: base + "pdfjs/iccs/",
  });
  return task.promise;
}

export interface RenderOpts {
  scale: number;
  annotations?: boolean;
  transparent?: boolean;
  /** Ritaglio in pixel del viewport: [x, y, w, h] */
  crop?: [number, number, number, number];
}

export async function renderPage(page: PDFPageProxy, opts: RenderOpts): Promise<HTMLCanvasElement> {
  const viewport = page.getViewport({ scale: opts.scale });
  const canvas = document.createElement("canvas");
  let transform: number[] | undefined;
  if (opts.crop) {
    const [x, y, w, h] = opts.crop;
    canvas.width = Math.max(1, Math.ceil(w));
    canvas.height = Math.max(1, Math.ceil(h));
    transform = [1, 0, 0, 1, -x, -y];
  } else {
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));
  }
  // Creiamo noi il contesto con il canale alfa: serve per gli appunti su sfondo trasparente.
  const ctx = canvas.getContext("2d", { alpha: true, willReadFrequently: true })!;
  await page.render({
    canvas: null,
    canvasContext: ctx,
    viewport,
    transform,
    annotationMode: opts.annotations ? pdfjs.AnnotationMode.ENABLE : pdfjs.AnnotationMode.DISABLE,
    background: opts.transparent ? "rgba(0,0,0,0)" : "rgb(255,255,255)",
    intent: "display",
  }).promise;
  return canvas;
}

/** Rende la pagina a una certa larghezza in pixel. */
export async function renderToWidth(
  page: PDFPageProxy,
  width: number,
  annotations = false,
): Promise<HTMLCanvasElement> {
  const base = page.getViewport({ scale: 1 });
  return renderPage(page, { scale: width / base.width, annotations });
}

export function toGray(canvas: HTMLCanvasElement): Uint8ClampedArray {
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const out = new Uint8ClampedArray(canvas.width * canvas.height);
  for (let i = 0, j = 0; j < out.length; i += 4, j++) {
    out[j] = (data[i] * 299 + data[i + 1] * 587 + data[i + 2] * 114) / 1000;
  }
  return out;
}

type R4 = [number, number, number, number];

export interface PageTextInfo {
  /** Testo del corpo della pagina (senza intestazioni, piè di pagina e numeri di pagina) */
  tokens: string[];
  /** Numeri di pagina (anche "pag. 12", "3/80"): sempre ignorati nei confronti */
  numRects: R4[];
  /** Altro testo nella fascia alta/bassa (intestazioni, titoli correnti, date, versioni) */
  bandRects: R4[];
  /** Firma del testo di intestazione: parole in minuscolo, cifre sostituite da #, in ordine alfabetico.
   *  Due pagine con la stessa firma hanno la stessa intestazione anche se è specchiata o con numeri diversi. */
  bandSig: string;
}

const PAGE_NUMBER = /^(?:pag(?:ina)?\.?|p\.?|page)?[\s\-–—.]*\d{1,4}(?:\s*(?:\/|di|of)\s*\d{1,4})?[\s\-–—.]*$/i;

/** Testo della pagina, separando corpo, numeri di pagina e intestazioni/piè di pagina. */
export async function pageText(page: PDFPageProxy): Promise<PageTextInfo> {
  const tc = await page.getTextContent();
  const [, y1, , y2] = page.view;
  const h = Math.abs(y2 - y1);
  const lo = Math.min(y1, y2);
  const tokens: string[] = [];
  const numRects: R4[] = [];
  const bandRects: R4[] = [];
  const bandWords: string[] = [];
  for (const item of tc.items) {
    if (!("str" in item)) continue;
    const s = item.str.trim();
    if (!s) continue;
    const t = item.transform as number[];
    const inBand = t[5] < lo + 0.09 * h || t[5] > lo + 0.91 * h;
    if (!inBand) {
      tokens.push(s);
      continue;
    }
    const rect: R4 = [t[4] - 3, t[5] - 3, t[4] + (item.width || 10) + 3, t[5] + (item.height || 10) + 3];
    if (PAGE_NUMBER.test(s)) {
      numRects.push(rect);
    } else {
      bandRects.push(rect);
      bandWords.push(s.toLowerCase().replace(/\d+/g, "#").replace(/\s+/g, " "));
    }
  }
  return { tokens, numRects, bandRects, bandSig: bandWords.sort().join("|") };
}

type Viewport = ReturnType<PDFPageProxy["getViewport"]>;

/** Rettangolo PDF → rettangolo in pixel del viewport [x1, y1, x2, y2]. */
export function vpRect(vp: Viewport, r: number[]): [number, number, number, number] {
  const a = vp.convertToViewportPoint(r[0], r[1]);
  const b = vp.convertToViewportPoint(r[2], r[3]);
  return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
}

export function closePdf(doc: PDFDocumentProxy) {
  return doc.loadingTask.destroy();
}
