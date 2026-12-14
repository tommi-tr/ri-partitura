import type { PDFDocument } from "pdf-lib";
import type { LoadedFile, NoteItem, Offset, PageMeta, PagePlan, Rect } from "../types";
import { clusterRects, mapRect, normRect, unionRect } from "./geometry";
import {
  alignRegion,
  changeBoxes,
  correlation,
  diffFraction,
  extractInk,
  inkGrid,
  type GrayImage,
  type PxBox,
} from "./image";
import { listNoteAnnots, loadLib } from "./annotations";
import { openPdf, pageText, renderPage, renderToWidth, toGray, vpRect, type PDFDocumentProxy } from "./pdfjs";

export const THUMB_W = 360; // larghezza per il confronto rapido
export const MID_W = 760; // larghezza per zone cambiate e allineamento

export interface Project {
  oldFile: LoadedFile;
  newFile: LoadedFile;
  cleanFile?: LoadedFile;
  oldDoc: PDFDocumentProxy;
  newDoc: PDFDocumentProxy;
  cleanDoc?: PDFDocumentProxy;
  oldLib: PDFDocument;
  oldMeta: PageMeta[];
  newMeta: PageMeta[];
  /** Appunti per pagina vecchia */
  items: NoteItem[][];
  plans: PagePlan[];
  /** Pagine vecchie senza corrispondenza */
  removed: number[];
  /** Nessuna annotazione modificabile trovata: probabilmente appunti "stampati" */
  flattenedSuspected: boolean;
  /** Pagine identiche nel testo ma con inchiostro in più (appunti stampati) */
  bakedPages: number;
}

export type Progress = (label: string, fraction: number) => void;

const yieldUI = () => new Promise((r) => setTimeout(r, 0));

async function readMeta(doc: PDFDocumentProxy, index: number): Promise<PageMeta> {
  const page = await doc.getPage(index + 1);
  const canvas = await renderToWidth(page, THUMB_W, false);
  const { tokens, numRects, bandRects, bandSig } = await pageText(page);
  const view = normRect(page.view);
  const vp = page.getViewport({ scale: 1 });
  const gray = toGray(canvas);
  maskMargins(canvas, page, [...numRects, ...bandRects] as Rect[]);
  const meta: PageMeta = {
    index,
    view,
    rotate: page.rotate,
    width: vp.width,
    height: vp.height,
    text: tokens.join(" "),
    tokens,
    margins: numRects as Rect[],
    bandRects: bandRects as Rect[],
    bandSig,
    gray,
    grayF: toGray(canvas),
    grayW: canvas.width,
    grayH: canvas.height,
  };
  page.cleanup();
  return meta;
}

function tokenCounts(tokens: string[]) {
  const m = new Map<string, number>();
  for (const t of tokens) m.set(t, (m.get(t) ?? 0) + 1);
  return m;
}

function dice(a: Map<string, number>, na: number, b: Map<string, number>, nb: number) {
  if (!na && !nb) return 1;
  if (!na || !nb) return 0;
  let common = 0;
  for (const [k, v] of a) {
    const w = b.get(k);
    if (w) common += Math.min(v, w);
  }
  return (2 * common) / (na + nb);
}

/** Matrice di somiglianza tra pagine vecchie e nuove (0..1). */
function similarityMatrix(oldMeta: PageMeta[], newMeta: PageMeta[]): number[][] {
  const G = [24, 34] as const;
  const og = oldMeta.map((m) => inkGrid({ data: m.gray, w: m.grayW, h: m.grayH }, G[0], G[1]));
  const ng = newMeta.map((m) => inkGrid({ data: m.gray, w: m.grayW, h: m.grayH }, G[0], G[1]));
  const ot = oldMeta.map((m) => tokenCounts(m.tokens));
  const nt = newMeta.map((m) => tokenCounts(m.tokens));
  return oldMeta.map((om, i) =>
    newMeta.map((nm, j) => {
      const img = Math.max(0, correlation(og[i], ng[j]));
      // la stessa intestazione (es. titolo della scena) è un indizio che sia la stessa pagina
      const head = om.bandSig && om.bandSig === nm.bandSig ? 0.12 : 0;
      if (om.tokens.length >= 5 && nm.tokens.length >= 5) {
        const txt = dice(ot[i], om.tokens.length, nt[j], nm.tokens.length);
        return Math.min(1, 0.55 * txt + 0.45 * img + head);
      }
      return Math.min(1, img + head);
    }),
  );
}

/**
 * Abbina le pagine nuove a quelle vecchie in due passi:
 * 1. "ancore": coppie praticamente identiche (confronto fine), in qualunque posizione: trova anche le pagine
 *    spostate di posto e non si confonde tra pagine che si somigliano (tutte righe e note);
 * 2. le pagine rimaste (modificate, nuove, tolte) vengono abbinate in sequenza.
 */
function matchPages(oldMeta: PageMeta[], newMeta: PageMeta[], sim: number[][]): (number | null)[] {
  const m = newMeta.length;
  const GW = 60,
    GH = 85;
  const grid = (x: PageMeta) => inkGrid({ data: x.gray, w: x.grayW, h: x.grayH }, GW, GH);
  const og = oldMeta.map(grid),
    ng = newMeta.map(grid);
  const mean = (a: Float32Array) => a.reduce((s, v) => s + v, 0) / a.length;
  const oInk = og.map(mean),
    nInk = ng.map(mean);
  const cand: { i: number; j: number; s: number }[] = [];
  const img = (x: PageMeta): GrayImage => ({ data: x.grayF, w: x.grayW, h: x.grayH });
  for (let j = 0; j < m; j++) {
    if (nInk[j] < 2) continue; // pagina vuota: ambigua, la lasciamo al passo 2
    // pre-selezione economica con la griglia, poi confronto pixel per pixel solo sui migliori
    const best = og
      .map((g, i) => ({ i, f: oInk[i] < 2 ? -1 : correlation(g, ng[j]) }))
      .filter((x) => x.f >= 0.8)
      .sort((x, y) => y.f - x.f)
      .slice(0, 6);
    for (const { i } of best) {
      const d = diffFraction(img(oldMeta[i]), img(newMeta[j]));
      if (d <= 0.002) cand.push({ i, j, s: -(d + 0.00005 * Math.abs(i - j)) }); // a parità, la più vicina
    }
  }
  cand.sort((a, b) => b.s - a.s);
  const match: (number | null)[] = new Array(m).fill(null);
  const usedOld = new Set<number>();
  for (const c of cand) {
    if (match[c.j] === null && !usedOld.has(c.i)) {
      match[c.j] = c.i;
      usedOld.add(c.i);
    }
  }
  const restOld = oldMeta.map((_, i) => i).filter((i) => !usedOld.has(i));
  const restNew = newMeta.map((_, j) => j).filter((j) => match[j] === null);
  if (restOld.length && restNew.length) {
    const sub = alignPages(
      restOld.map((i) => restNew.map((j) => sim[i][j])),
      restOld.length,
      restNew.length,
    );
    sub.forEach((o, k) => {
      if (o !== null) match[restNew[k]] = restOld[o];
    });
  }
  return match;
}

/** Allineamento di sequenze (come un "diff"): abbina le pagine mantenendo l'ordine. */
function alignPages(sim: number[][], n: number, m: number): (number | null)[] {
  const T = 0.42; // sotto questa soglia due pagine non vengono abbinate
  const S: Float64Array[] = Array.from({ length: n + 1 }, () => new Float64Array(m + 1));
  for (let i = 1; i <= n; i++)
    for (let j = 1; j <= m; j++) {
      const s = sim[i - 1][j - 1];
      const match = s >= T ? S[i - 1][j - 1] + (s - T) + 0.05 : -Infinity;
      S[i][j] = Math.max(match, S[i - 1][j], S[i][j - 1]);
    }
  const res: (number | null)[] = new Array(m).fill(null);
  let i = n,
    j = m;
  while (i > 0 && j > 0) {
    const s = sim[i - 1][j - 1];
    if (s >= T && Math.abs(S[i][j] - (S[i - 1][j - 1] + (s - T) + 0.05)) < 1e-9) {
      res[j - 1] = i - 1;
      i--;
      j--;
    } else if (S[i][j] === S[i - 1][j]) i--;
    else j--;
  }
  return res;
}

function sameTokens(a: string[], b: string[]) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

// ---------- immagini a media risoluzione (con piccola cache) ----------

const midCache = new Map<string, GrayImage>();
let docIds = new WeakMap<object, number>();
let nextDocId = 1;
function docKey(doc: object) {
  if (!docIds.has(doc)) docIds.set(doc, nextDocId++);
  return docIds.get(doc)!;
}

/** Imbianca le zone indicate (unità PDF): serve a ignorare i numeri di pagina nei confronti. */
function maskMargins(c: HTMLCanvasElement, page: Awaited<ReturnType<PDFDocumentProxy["getPage"]>>, margins: Rect[]) {
  if (!margins.length) return;
  const vp = page.getViewport({ scale: c.width / page.getViewport({ scale: 1 }).width });
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#fff";
  for (const m of margins) {
    const r = vpRect(vp, m);
    ctx.fillRect(r[0], r[1], r[2] - r[0], r[3] - r[1]);
  }
}

/**
 * Zone da ignorare confrontando una pagina vecchia e una nuova: i numeri di pagina sempre; il testo di
 * intestazione/piè di pagina solo se è lo stesso nelle due pagine (anche se spostato da un lato all'altro).
 */
export function pairMask(om: PageMeta, nm: PageMeta) {
  const same = om.bandSig === nm.bandSig;
  return {
    old: same ? [...om.margins, ...om.bandRects] : om.margins,
    neu: same ? [...nm.margins, ...nm.bandRects] : nm.margins,
    key: same ? "t" : "n",
  };
}

export async function midGray(
  doc: PDFDocumentProxy,
  index: number,
  margins: Rect[] = [],
  maskKey = "n",
): Promise<GrayImage> {
  const key = `${docKey(doc)}:${index}:${maskKey}`;
  const hit = midCache.get(key);
  if (hit) {
    midCache.delete(key);
    midCache.set(key, hit);
    return hit;
  }
  const page = await doc.getPage(index + 1);
  const c = await renderToWidth(page, MID_W, false);
  maskMargins(c, page, margins);
  const img = { data: toGray(c), w: c.width, h: c.height };
  midCache.set(key, img);
  while (midCache.size > 12) midCache.delete(midCache.keys().next().value!);
  return img;
}

export function resetCaches() {
  midCache.clear();
  docIds = new WeakMap();
}

/** Documento usato come "versione vecchia senza appunti" per i confronti. */
export function refDoc(p: Pick<Project, "oldDoc" | "cleanDoc">, index: number) {
  return p.cleanDoc && index < p.cleanDoc.numPages ? p.cleanDoc : p.oldDoc;
}

/** Calcola gli spostamenti automatici per i gruppi di appunti indicati. */
export async function autoAlign(
  p: Project,
  oldIndex: number,
  newIndex: number,
  itemIds?: Set<string>,
): Promise<{ offsets: Record<string, Offset>; uncertain: Record<string, boolean> }> {
  const items = p.items[oldIndex].filter((it) => !itemIds || itemIds.has(it.id));
  const offsets: Record<string, Offset> = {};
  const uncertain: Record<string, boolean> = {};
  if (!items.length) return { offsets, uncertain };
  const om = p.oldMeta[oldIndex],
    nm = p.newMeta[newIndex];
  const mk = pairMask(p.oldMeta[oldIndex], p.newMeta[newIndex]);
  const [oImg, nImg] = await Promise.all([
    midGray(refDoc(p, oldIndex), oldIndex, mk.old, mk.key),
    midGray(p.newDoc, newIndex, mk.neu, mk.key),
  ]);
  const oPage = await refDoc(p, oldIndex).getPage(oldIndex + 1);
  const nPage = await p.newDoc.getPage(newIndex + 1);
  const oVp = oPage.getViewport({ scale: MID_W / oPage.getViewport({ scale: 1 }).width });
  const nVp = nPage.getViewport({ scale: MID_W / nPage.getViewport({ scale: 1 }).width });

  const groups = new Map<number, NoteItem[]>();
  for (const it of items) {
    const g = groups.get(it.cluster) ?? [];
    g.push(it);
    groups.set(it.cluster, g);
  }
  for (const group of groups.values()) {
    const r = unionRect(group.map((g) => g.rect));
    const ob = vpRect(oVp, r);
    const nb = vpRect(nVp, mapRect(r, om.view, nm.view));
    const box: PxBox = [ob[0], ob[1], ob[2] - ob[0], ob[3] - ob[1]];
    const res = alignRegion(oImg, nImg, box, [nb[0], nb[1]]);
    const p0 = nVp.convertToPdfPoint(0, 0);
    const p1 = nVp.convertToPdfPoint(res.dx, res.dy);
    const off = { dx: p1[0] - p0[0], dy: p1[1] - p0[1] };
    for (const it of group) {
      offsets[it.id] = res.confident ? off : { dx: 0, dy: 0 };
      if (!res.confident) uncertain[it.id] = true;
    }
    await yieldUI();
  }
  return { offsets, uncertain };
}

export async function computeChanges(p: Project, oldIndex: number, newIndex: number) {
  const mk = pairMask(p.oldMeta[oldIndex], p.newMeta[newIndex]);
  const [oImg, nImg] = await Promise.all([
    midGray(refDoc(p, oldIndex), oldIndex, mk.old, mk.key),
    midGray(p.newDoc, newIndex, mk.neu, mk.key),
  ]);
  const { boxes, fraction } = changeBoxes(oImg, nImg);
  const nPage = await p.newDoc.getPage(newIndex + 1);
  const nVp = nPage.getViewport({ scale: MID_W / nPage.getViewport({ scale: 1 }).width });
  const rects: Rect[] = boxes
    .filter((b) => b[2] * b[3] > 30)
    .map((b) => {
      const a = nVp.convertToPdfPoint(b[0], b[1]);
      const c = nVp.convertToPdfPoint(b[0] + b[2], b[1] + b[3]);
      return normRect([a[0], a[1], c[0], c[1]]);
    });
  return { rects, rewritten: fraction > 0.35 || rects.length > 25 };
}

// ---------- confronto preciso tra due pagine ----------

async function midRGB(doc: PDFDocumentProxy, index: number, margins: Rect[]): Promise<ImageData> {
  const page = await doc.getPage(index + 1);
  const c = await renderToWidth(page, MID_W, false);
  maskMargins(c, page, margins);
  return c.getContext("2d", { willReadFrequently: true })!.getImageData(0, 0, c.width, c.height);
}

/**
 * Confronta due pagine a media risoluzione.
 * - musicCells: zone in cui cambia qualcosa di nero/grigio (musica, testo)
 * - colorPixels: pixel in più colorati sulla pagina vecchia (probabili appunti "stampati")
 */
async function preciseCompare(
  oldDoc: PDFDocumentProxy,
  oi: number,
  oldMargins: Rect[],
  newDoc: PDFDocumentProxy,
  nj: number,
  newMargins: Rect[],
) {
  const [a, b] = await Promise.all([midRGB(oldDoc, oi, oldMargins), midRGB(newDoc, nj, newMargins)]);
  if (a.width !== b.width || Math.abs(a.height - b.height) > 2) return { musicCells: Infinity, colorPixels: 0 };
  const w = a.width,
    h = Math.min(a.height, b.height);
  const cell = 6,
    cw = Math.ceil(w / cell);
  const counts = new Map<number, number>();
  let colorPixels = 0;
  const A = a.data,
    B = b.data;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const ga = (A[i] + A[i + 1] + A[i + 2]) / 3,
        gb = (B[i] + B[i + 1] + B[i + 2]) / 3;
      if (Math.abs(ga - gb) <= 70) continue;
      const satA = Math.max(A[i], A[i + 1], A[i + 2]) - Math.min(A[i], A[i + 1], A[i + 2]);
      if (satA > 60 && gb > 150) {
        colorPixels++;
        continue;
      }
      const k = ((y / cell) | 0) * cw + ((x / cell) | 0);
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
  let musicCells = 0;
  for (const v of counts.values()) if (v >= 3) musicCells++;
  return { musicCells, colorPixels };
}

type PairClass = { status: "identical" | "modified"; useOldPage: boolean };

async function classifyPair(
  p: Pick<Project, "oldDoc" | "cleanDoc" | "newDoc" | "oldMeta" | "newMeta">,
  oi: number,
  nj: number,
): Promise<PairClass> {
  const om = p.oldMeta[oi],
    nm = p.newMeta[nj];
  if (!sameTokens(om.tokens, nm.tokens) || om.bandSig !== nm.bandSig) return { status: "modified", useOldPage: false };
  const df = diffFraction({ data: om.gray, w: om.grayW, h: om.grayH }, { data: nm.gray, w: nm.grayW, h: nm.grayH });
  if (df > 0.05) return { status: "modified", useOldPage: false };
  const mk = pairMask(om, nm);
  const cmp = await preciseCompare(refDoc(p, oi), oi, mk.old, p.newDoc, nj, mk.neu);
  if (cmp.musicCells > 0) return { status: "modified", useOldPage: false };
  // Pagina uguale. Se senza la versione pulita restano segni colorati, sono appunti "stampati":
  // teniamo la pagina vecchia così com'è.
  return { status: "identical", useOldPage: !p.cleanDoc && cmp.colorPixels > 30 };
}

// ---------- estrazione inchiostro "stampato" ----------

const INK_SCALE = 2;

async function extractInkItems(
  annotated: PDFDocumentProxy,
  clean: PDFDocumentProxy,
  index: number,
  startCluster: number,
): Promise<NoteItem[]> {
  if (index >= clean.numPages) return [];
  const [pa, pc] = await Promise.all([annotated.getPage(index + 1), clean.getPage(index + 1)]);
  const ca = await renderPage(pa, { scale: INK_SCALE, annotations: false });
  const cc = await renderPage(pc, { scale: INK_SCALE, annotations: false });
  const ia = ca.getContext("2d")!.getImageData(0, 0, ca.width, ca.height);
  const ic = cc.getContext("2d")!.getImageData(0, 0, cc.width, cc.height);
  const res = extractInk(ia, ic);
  if (!res) return [];
  // pagina completamente diversa: non è la stessa pagina
  const area = res.boxes.reduce((s, b) => s + b[2] * b[3], 0);
  if (area > 0.6 * ca.width * ca.height) return [];
  const vp = pa.getViewport({ scale: INK_SCALE });
  const full = document.createElement("canvas");
  full.width = res.rgba.width;
  full.height = res.rgba.height;
  full.getContext("2d")!.putImageData(res.rgba, 0, 0);
  const out: NoteItem[] = [];
  let k = 0;
  for (const b of res.boxes) {
    if (b[2] * b[3] < 40) continue;
    const c = document.createElement("canvas");
    c.width = b[2];
    c.height = b[3];
    c.getContext("2d")!.drawImage(full, b[0], b[1], b[2], b[3], 0, 0, b[2], b[3]);
    const blob = await new Promise<Blob | null>((r) => c.toBlob(r, "image/png"));
    if (!blob) continue;
    const png = new Uint8Array(await blob.arrayBuffer());
    const a = vp.convertToPdfPoint(b[0], b[1]);
    const d = vp.convertToPdfPoint(b[0] + b[2], b[1] + b[3]);
    out.push({
      id: `i${index}-${k}`,
      kind: "ink",
      oldPage: index,
      subtype: "Inchiostro",
      rect: normRect([a[0], a[1], d[0], d[1]]),
      png,
      cluster: startCluster + k++,
    });
  }
  return out;
}

// ---------- analisi completa ----------

export function emptyPlan(newIndex: number): PagePlan {
  return {
    newIndex,
    oldIndex: null,
    autoOldIndex: null,
    status: "new",
    similarity: 0,
    offsets: {},
    excluded: {},
    uncertain: {},
    changes: [],
    rewritten: false,
    reviewed: false,
    keepOldAsReference: false,
    useOldPage: false,
  };
}

/** Ricalcola un piano quando l'utente cambia la pagina vecchia di riferimento. */
export async function planForPair(p: Project, newIndex: number, oldIndex: number | null): Promise<PagePlan> {
  const plan = emptyPlan(newIndex);
  plan.oldIndex = oldIndex;
  const prev = p.plans[newIndex];
  plan.autoOldIndex = prev?.autoOldIndex ?? null;
  if (oldIndex === null) return plan;
  plan.similarity = similarityMatrix([p.oldMeta[oldIndex]], [p.newMeta[newIndex]])[0][0];
  const cls = await classifyPair(p, oldIndex, newIndex);
  if (cls.status === "identical") {
    plan.status = "identical";
    plan.useOldPage = cls.useOldPage;
    plan.reviewed = true;
    return plan;
  }
  plan.status = "modified";
  const ch = await computeChanges(p, oldIndex, newIndex);
  plan.changes = ch.rects;
  plan.rewritten = ch.rewritten;
  const al = await autoAlign(p, oldIndex, newIndex);
  plan.offsets = al.offsets;
  plan.uncertain = al.uncertain;
  return plan;
}

export async function analyze(
  oldFile: LoadedFile,
  newFile: LoadedFile,
  cleanFile: LoadedFile | undefined,
  progress: Progress,
): Promise<Project> {
  resetCaches();
  progress("Apro i file…", 0);
  const [oldDoc, newDoc, cleanDoc] = await Promise.all([
    openPdf(oldFile.bytes),
    openPdf(newFile.bytes),
    cleanFile ? openPdf(cleanFile.bytes) : Promise.resolve(undefined),
  ]);
  const oldLib = await loadLib(oldFile.bytes);
  const ref = cleanDoc ?? oldDoc;
  const n = ref.numPages,
    m = newDoc.numPages;
  const nOld = oldDoc.numPages;

  const oldMeta: PageMeta[] = [];
  const newMeta: PageMeta[] = [];
  const total = nOld + m;
  for (let i = 0; i < nOld; i++) {
    progress(`Leggo la partitura vecchia (pagina ${i + 1} di ${nOld})`, (0.45 * i) / total);
    // Per i confronti usiamo la versione pulita se c'è, altrimenti la vecchia senza annotazioni
    oldMeta.push(await readMeta(i < n ? ref : oldDoc, i));
    await yieldUI();
  }
  for (let j = 0; j < m; j++) {
    progress(`Leggo la partitura nuova (pagina ${j + 1} di ${m})`, (0.45 * (nOld + j)) / total);
    newMeta.push(await readMeta(newDoc, j));
    await yieldUI();
  }

  // Appunti presenti nella partitura vecchia
  progress("Cerco i tuoi appunti…", 0.47);
  const items: NoteItem[][] = [];
  for (let i = 0; i < nOld; i++) {
    const raw = listNoteAnnots(oldLib, i);
    const clusters = clusterRects(
      raw.map((r) => r.rect),
      8,
    );
    const list: NoteItem[] = raw.map((r, k) => ({
      id: `a${i}-${r.annotIndex}`,
      kind: "annot",
      oldPage: i,
      annotIndex: r.annotIndex,
      subtype: r.subtype,
      rect: r.rect,
      cluster: clusters[k],
    }));
    items.push(list);
  }
  if (cleanDoc) {
    for (let i = 0; i < nOld; i++) {
      progress(`Estraggo gli appunti scritti sulla pagina ${i + 1} di ${nOld}`, 0.47 + (0.13 * i) / nOld);
      const start = items[i].length ? Math.max(...items[i].map((x) => x.cluster)) + 1 : 0;
      const ink = await extractInkItems(oldDoc, cleanDoc, i, start);
      // raggruppa l'inchiostro vicino
      const cl = clusterRects(
        ink.map((x) => x.rect),
        6,
      );
      ink.forEach((x, k) => (x.cluster = start + cl[k]));
      items[i].push(...ink);
      await yieldUI();
    }
  }
  const totalItems = items.reduce((s, l) => s + l.length, 0);

  progress("Abbino le pagine vecchie e nuove…", 0.6);
  await yieldUI();
  const sim = similarityMatrix(oldMeta, newMeta);
  const match = matchPages(oldMeta, newMeta, sim);

  const plans: PagePlan[] = [];
  let bakedPages = 0;
  for (let j = 0; j < m; j++) {
    const i = match[j];
    const plan = emptyPlan(j);
    if (i !== null) {
      plan.oldIndex = i;
      plan.autoOldIndex = i;
      plan.similarity = sim[i][j];
      progress(`Confronto la pagina ${j + 1} di ${m}`, 0.6 + (0.1 * j) / m);
      const cls = await classifyPair({ oldDoc, cleanDoc, newDoc, oldMeta, newMeta }, i, j);
      plan.status = cls.status;
      plan.useOldPage = cls.useOldPage;
      if (cls.status === "identical") plan.reviewed = true;
      if (cls.useOldPage) bakedPages++;
    }
    plans.push(plan);
  }

  // Zone cambiate + allineamento automatico per le pagine modificate
  const modified = plans.filter((p) => p.status === "modified");
  const proj: Project = {
    oldFile,
    newFile,
    cleanFile,
    oldDoc,
    newDoc,
    cleanDoc,
    oldLib,
    oldMeta,
    newMeta,
    items,
    plans,
    removed: [],
    flattenedSuspected: totalItems === 0,
    bakedPages,
  };
  for (let k = 0; k < modified.length; k++) {
    const plan = modified[k];
    progress(
      `Analizzo le pagine modificate (${k + 1} di ${modified.length}) e riposiziono gli appunti`,
      0.7 + (0.29 * k) / Math.max(1, modified.length),
    );
    const ch = await computeChanges(proj, plan.oldIndex!, plan.newIndex);
    plan.changes = ch.rects;
    plan.rewritten = ch.rewritten;
    if (items[plan.oldIndex!].length) {
      const al = await autoAlign(proj, plan.oldIndex!, plan.newIndex);
      plan.offsets = al.offsets;
      plan.uncertain = al.uncertain;
    }
    await yieldUI();
  }
  const used = new Set(plans.map((p) => p.oldIndex).filter((x): x is number => x !== null));
  proj.removed = oldMeta.map((_, i) => i).filter((i) => !used.has(i));
  progress("Fatto!", 1);
  return proj;
}
