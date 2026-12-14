import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFObjectCopier,
  PDFPage,
  PDFRef,
} from "pdf-lib";
import type { NoteItem, Offset, Rect } from "../types";
import { mapPoint, normRect } from "./geometry";

/** Tipi di annotazione che consideriamo "appunti". */
const NOTE_SUBTYPES = new Set([
  "Ink",
  "Stamp",
  "FreeText",
  "Text",
  "Square",
  "Circle",
  "Line",
  "Polygon",
  "PolyLine",
  "Highlight",
  "Underline",
  "StrikeOut",
  "Squiggly",
  "Caret",
  "FileAttachment",
  "Sound",
]);

/** Chiavi da togliere prima di copiare un'annotazione in un altro documento
 *  (riferimenti alla pagina e ad altre annotazioni, struttura logica). */
const STRIP_KEYS = ["P", "Popup", "Parent", "IRT", "StructParent", "OC"];

export async function loadLib(bytes: Uint8Array): Promise<PDFDocument> {
  return PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false, throwOnInvalidObject: false });
}

function annotsArray(page: PDFPage): PDFArray | undefined {
  const a = page.node.lookup(PDFName.of("Annots"));
  return a instanceof PDFArray ? a : undefined;
}

function numArray(doc: PDFDocument, v: unknown): number[] | null {
  const arr = v instanceof PDFRef ? doc.context.lookup(v) : v;
  if (!(arr instanceof PDFArray)) return null;
  const out: number[] = [];
  for (let i = 0; i < arr.size(); i++) {
    const n = arr.lookup(i);
    if (!(n instanceof PDFNumber)) return null;
    out.push(n.asNumber());
  }
  return out;
}

export interface RawAnnot {
  annotIndex: number;
  subtype: string;
  rect: Rect;
}

export function listNoteAnnots(doc: PDFDocument, pageIndex: number): RawAnnot[] {
  const page = doc.getPage(pageIndex);
  const annots = annotsArray(page);
  if (!annots) return [];
  const out: RawAnnot[] = [];
  for (let k = 0; k < annots.size(); k++) {
    const d = annots.lookup(k);
    if (!(d instanceof PDFDict)) continue;
    const st = d.lookup(PDFName.of("Subtype"));
    const subtype = st instanceof PDFName ? st.decodeText() : "";
    if (!NOTE_SUBTYPES.has(subtype)) continue;
    const f = d.lookup(PDFName.of("F"));
    if (f instanceof PDFNumber && f.asNumber() & 2) continue; // nascosta
    const r = numArray(doc, d.get(PDFName.of("Rect")));
    if (!r || r.length !== 4) continue;
    const rect = normRect(r);
    if (rect[2] - rect[0] <= 0 && rect[3] - rect[1] <= 0) continue;
    out.push({ annotIndex: k, subtype, rect });
  }
  return out;
}

/** Copia un'annotazione da `src` (pagina `srcPage`) a `dst` e la aggiunge a `dstPage`,
 *  trasformandone le coordinate con `tf`. */
export function copyAnnotation(
  src: PDFDocument,
  srcPageIndex: number,
  annotIndex: number,
  dst: PDFDocument,
  dstPage: PDFPage,
  copier: PDFObjectCopier,
  tf: (x: number, y: number) => [number, number],
): boolean {
  const annots = annotsArray(src.getPage(srcPageIndex));
  const d = annots?.lookup(annotIndex);
  if (!(d instanceof PDFDict)) return false;
  const clone = d.clone(src.context);
  for (const k of STRIP_KEYS) clone.delete(PDFName.of(k));
  const copied = copier.copy(clone) as PDFDict;
  transformAnnotGeometry(dst, copied, tf);
  copied.set(PDFName.of("P"), dstPage.ref);
  const ref = dst.context.register(copied);
  addAnnotRef(dst, dstPage, ref);
  return true;
}

export function addAnnotRef(doc: PDFDocument, page: PDFPage, ref: PDFRef) {
  const existing = page.node.lookup(PDFName.of("Annots"));
  if (existing instanceof PDFArray) {
    existing.push(ref);
  } else {
    page.node.set(PDFName.of("Annots"), doc.context.obj([ref]));
  }
}

function transformAnnotGeometry(doc: PDFDocument, d: PDFDict, tf: (x: number, y: number) => [number, number]) {
  const setPoints = (key: string) => {
    const v = numArray(doc, d.get(PDFName.of(key)));
    if (!v) return;
    const out: number[] = [];
    for (let i = 0; i + 1 < v.length; i += 2) out.push(...tf(v[i], v[i + 1]));
    d.set(PDFName.of(key), doc.context.obj(out));
  };
  const rect = numArray(doc, d.get(PDFName.of("Rect")));
  if (rect && rect.length === 4) {
    const [x1, y1] = tf(rect[0], rect[1]);
    const [x2, y2] = tf(rect[2], rect[3]);
    d.set(PDFName.of("Rect"), doc.context.obj(normRect([x1, y1, x2, y2])));
  }
  for (const k of ["QuadPoints", "Vertices", "L", "CL"]) setPoints(k);
  const ink = d.lookup(PDFName.of("InkList"));
  if (ink instanceof PDFArray) {
    const lists: number[][] = [];
    for (let i = 0; i < ink.size(); i++) {
      const v = numArray(doc, ink.get(i));
      if (!v) continue;
      const out: number[] = [];
      for (let j = 0; j + 1 < v.length; j += 2) out.push(...tf(v[j], v[j + 1]));
      lists.push(out);
    }
    d.set(PDFName.of("InkList"), doc.context.obj(lists));
  }
}

/** Funzione di trasformazione punto per punto dalla pagina vecchia a quella nuova. */
export function makeTransform(oldView: Rect, newView: Rect, off: Offset) {
  return (x: number, y: number) => mapPoint(x, y, oldView, newView, off);
}

/** Crea un'annotazione Stamp con un'immagine PNG come aspetto (usata per l'inchiostro estratto). */
export async function addImageStamp(doc: PDFDocument, page: PDFPage, png: Uint8Array, rect: Rect, title: string) {
  const img = await doc.embedPng(png);
  const w = rect[2] - rect[0],
    h = rect[3] - rect[1];
  const ap = doc.context.stream(`q ${fmt(w)} 0 0 ${fmt(h)} 0 0 cm /Im0 Do Q`, {
    Type: "XObject",
    Subtype: "Form",
    BBox: [0, 0, w, h],
    Resources: { XObject: { Im0: img.ref } },
  });
  const apRef = doc.context.register(ap);
  const annot = doc.context.obj({
    Type: "Annot",
    Subtype: "Stamp",
    Rect: rect,
    F: 4,
    T: pdfString(doc, title),
    Contents: pdfString(doc, "Appunti trasferiti dalla versione precedente"),
    NM: pdfString(doc, `ripartitura-${Math.random().toString(36).slice(2)}`),
    AP: { N: apRef },
    P: page.ref,
  });
  addAnnotRef(doc, page, doc.context.register(annot));
}

/** Rettangolo tratteggiato che evidenzia una zona cambiata. */
export function addChangeBox(doc: PDFDocument, page: PDFPage, rect: Rect, text: string) {
  const pad = 3;
  const r: Rect = [rect[0] - pad, rect[1] - pad, rect[2] + pad, rect[3] + pad];
  const w = r[2] - r[0],
    h = r[3] - r[1];
  const lw = 1.4;
  const ap = doc.context.stream(
    `q 0.96 0.45 0.05 RG ${lw} w [5 3] 0 d ${fmt(lw / 2)} ${fmt(lw / 2)} ${fmt(w - lw)} ${fmt(h - lw)} re S Q`,
    { Type: "XObject", Subtype: "Form", BBox: [0, 0, w, h] },
  );
  const annot = doc.context.obj({
    Type: "Annot",
    Subtype: "Square",
    Rect: r,
    F: 4,
    C: [0.96, 0.45, 0.05],
    BS: { W: lw, S: "D", D: [5, 3] },
    CA: 0.9,
    T: pdfString(doc, "RiPartitura"),
    Contents: pdfString(doc, text),
    NM: pdfString(doc, `ripartitura-${Math.random().toString(36).slice(2)}`),
    AP: { N: doc.context.register(ap) },
    P: page.ref,
  });
  addAnnotRef(doc, page, doc.context.register(annot));
}

/** Nota adesiva (icona a fumetto) nell'angolo in alto a destra. */
export function addStickyNote(doc: PDFDocument, page: PDFPage, text: string, color: [number, number, number]) {
  const box = page.getCropBox();
  const x = box.x + box.width - 30,
    y = box.y + box.height - 30;
  const annot = doc.context.obj({
    Type: "Annot",
    Subtype: "Text",
    Rect: [x, y, x + 20, y + 20],
    F: 4,
    Name: "Comment",
    C: color,
    T: pdfString(doc, "RiPartitura"),
    Contents: pdfString(doc, text),
    NM: pdfString(doc, `ripartitura-${Math.random().toString(36).slice(2)}`),
    Open: false,
    P: page.ref,
  });
  addAnnotRef(doc, page, doc.context.register(annot));
}

function fmt(n: number) {
  return (Math.round(n * 1000) / 1000).toString();
}

/** Stringa PDF in UTF-16 (sicura per le lettere accentate). */
function pdfString(_doc: PDFDocument, s: string) {
  return PDFHexString.fromText(s);
}

/** Documento temporaneo con un'annotazione per pagina: serve a disegnare ogni appunto separatamente. */
export async function buildSpriteDoc(src: PDFDocument, pageIndex: number, items: NoteItem[]): Promise<Uint8Array> {
  const out = await PDFDocument.create();
  const srcPage = src.getPage(pageIndex);
  const copier = PDFObjectCopier.for(src.context, out.context);
  const mb = srcPage.getMediaBox();
  const cb = srcPage.getCropBox();
  const rot = srcPage.getRotation().angle;
  for (const it of items) {
    const p = out.addPage([mb.width, mb.height]);
    p.setMediaBox(mb.x, mb.y, mb.width, mb.height);
    p.setCropBox(cb.x, cb.y, cb.width, cb.height);
    if (rot) p.node.set(PDFName.of("Rotate"), out.context.obj(rot));
    if (it.kind === "annot" && it.annotIndex !== undefined) {
      copyAnnotation(src, pageIndex, it.annotIndex, out, p, copier, (x, y) => [x, y]);
    }
  }
  return out.save({ useObjectStreams: false });
}
