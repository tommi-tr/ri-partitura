/**
 * Genera due piccole partiture di esempio (vecchia con appunti, nuova con modifiche)
 * per provare l'app senza file propri.
 */
import { PDFDocument, PDFPage, StandardFonts, rgb, type PDFFont } from "pdf-lib";
import { addAnnotRef } from "./annotations";

const W = 595,
  H = 842;
const SYS_GAP = 130;
const TOP = 720;

function rand(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

interface SysSpec {
  seed: number;
  bar: number;
}

function drawSystem(page: PDFPage, font: PDFFont, y: number, spec: SysSpec, changed = false) {
  const left = 50,
    right = W - 40;
  for (let k = 0; k < 5; k++) {
    page.drawLine({ start: { x: left, y: y - k * 7 }, end: { x: right, y: y - k * 7 }, thickness: 0.6 });
  }
  page.drawText(String(spec.bar), { x: left, y: y + 8, size: 8, font });
  // stanghette
  const bars = 4;
  for (let b = 0; b <= bars; b++) {
    const x = left + ((right - left) * b) / bars;
    page.drawLine({ start: { x, y }, end: { x, y: y - 28 }, thickness: 0.8 });
  }
  const r = rand(spec.seed);
  for (let b = 0; b < bars; b++) {
    for (let n = 0; n < 4; n++) {
      const x = left + 18 + ((right - left) / bars) * b + n * 27;
      let step = Math.floor(r() * 9);
      if (changed && b === 2 && n === 1) step = (step + 4) % 9;
      const ny = y - 28 + step * 3.5;
      page.drawEllipse({ x, y: ny, xScale: 4.2, yScale: 3, color: rgb(0, 0, 0) });
      page.drawLine({ start: { x: x + 4, y: ny }, end: { x: x + 4, y: ny + 22 }, thickness: 0.9 });
    }
  }
  // testo cantato
  const words = ["Ah", "per", "pie", "tà", "ti", "chie", "do", "a", "mor", "mio", "dol", "ce"];
  for (let k = 0; k < 8; k++) {
    page.drawText(words[(spec.seed + k) % words.length], { x: left + 14 + k * 62, y: y - 46, size: 9, font });
  }
}

function drawPage(
  page: PDFPage,
  font: PDFFont,
  bold: PDFFont,
  title: string,
  systems: SysSpec[],
  pageNo: number,
  changedSys = -1,
) {
  // Intestazione e numero di pagina "a specchio": cambiano lato tra pagine pari e dispari
  const odd = pageNo % 2 === 1;
  const sub = "Partitura di esempio";
  const titleW = bold.widthOfTextAtSize(title, 15);
  page.drawText(title, { x: odd ? 50 : W - 50 - titleW, y: 790, size: 15, font: bold });
  page.drawText(sub, { x: odd ? W - 50 - font.widthOfTextAtSize(sub, 9) : 50, y: 792, size: 9, font });
  systems.forEach((s, k) => drawSystem(page, font, TOP - k * SYS_GAP, s, k === changedSys));
  // numero di pagina in basso, sul lato esterno
  const label = String(pageNo);
  page.drawText(label, { x: odd ? W - 50 - font.widthOfTextAtSize(label, 10) : 50, y: 36, size: 10, font });
}

/** Annotazione a mano libera (come quelle della penna su iPad). */
function ink(doc: PDFDocument, page: PDFPage, strokes: number[][], color: [number, number, number], width = 2) {
  const xs = strokes.flat().filter((_, i) => i % 2 === 0);
  const ys = strokes.flat().filter((_, i) => i % 2 === 1);
  const rect = [Math.min(...xs) - width, Math.min(...ys) - width, Math.max(...xs) + width, Math.max(...ys) + width];
  let cs = `${color.join(" ")} RG ${width} w 1 J 1 j `;
  for (const s of strokes) {
    cs += `${s[0]} ${s[1]} m `;
    for (let i = 2; i < s.length; i += 2) cs += `${s[i]} ${s[i + 1]} l `;
    cs += "S ";
  }
  const ap = doc.context.register(doc.context.stream(cs, { Type: "XObject", Subtype: "Form", BBox: rect }));
  const annot = doc.context.obj({
    Type: "Annot",
    Subtype: "Ink",
    Rect: rect,
    F: 4,
    C: color,
    BS: { W: width },
    InkList: strokes,
    AP: { N: ap },
    P: page.ref,
  });
  addAnnotRef(doc, page, doc.context.register(annot));
}

function circle(cx: number, cy: number, rx: number, ry: number) {
  const pts: number[] = [];
  for (let a = 0; a <= 360; a += 15) {
    const t = (a * Math.PI) / 180;
    pts.push(+(cx + rx * Math.cos(t)).toFixed(1), +(cy + ry * Math.sin(t)).toFixed(1));
  }
  return pts;
}

function scribble(x: number, y: number, text: "rit" | "piano" | "respiro" | "fermata") {
  // Segni stilizzati, abbastanza diversi tra loro da riconoscerli
  switch (text) {
    case "rit":
      return [
        [x, y, x + 4, y + 10, x + 8, y, x + 12, y + 10, x + 16, y],
        [x + 20, y, x + 22, y + 10],
        [x + 26, y + 12, x + 26, y, x + 30, y + 2],
      ];
    case "piano":
      return [[x, y - 4, x + 3, y + 10, x + 10, y + 8, x + 8, y + 2, x + 2, y + 3]];
    case "respiro":
      return [[x, y, x + 4, y + 10, x + 6, y + 14]];
    case "fermata":
      return [circle(x + 8, y, 9, 5).slice(0, 26), circle(x + 8, y + 1, 1.5, 1.5)];
  }
}

export async function makeDemo(): Promise<{ old: Uint8Array; neu: Uint8Array }> {
  const specs = (p: number) => Array.from({ length: 5 }, (_, k) => ({ seed: p * 31 + k * 7 + 3, bar: p * 20 + k * 4 + 1 }));

  // ----- vecchia versione con appunti -----
  const old = await PDFDocument.create();
  let font = await old.embedFont(StandardFonts.Helvetica);
  let bold = await old.embedFont(StandardFonts.HelveticaBold);
  const RED: [number, number, number] = [0.85, 0.1, 0.1];
  const BLUE: [number, number, number] = [0.1, 0.3, 0.85];
  for (let p = 0; p < 4; p++) {
    const page = old.addPage([W, H]);
    drawPage(page, font, bold, `Atto I – Scena ${p + 1}`, specs(p), p + 1);
  }
  const op = old.getPages();
  // pagina 1
  ink(old, op[0], [circle(200, TOP - 14, 30, 22)], RED);
  ink(old, op[0], scribble(380, TOP - 2 * SYS_GAP + 16, "rit"), BLUE);
  // pagina 2
  ink(old, op[1], scribble(150, TOP - SYS_GAP + 14, "respiro"), BLUE, 2.4);
  ink(old, op[1], [circle(320, TOP - 2 * SYS_GAP - 14, 22, 18)], RED);
  ink(old, op[1], scribble(460, TOP - 3 * SYS_GAP + 18, "fermata"), BLUE);
  // pagina 3 (nella nuova versione avrà un sistema in più in alto)
  ink(old, op[2], [circle(250, TOP - SYS_GAP - 14, 26, 20)], RED);
  ink(old, op[2], scribble(120, TOP - 2 * SYS_GAP + 16, "piano"), BLUE, 2.2);
  ink(old, op[2], scribble(400, TOP - 3 * SYS_GAP + 16, "rit"), BLUE);
  // pagina 4
  ink(old, op[3], scribble(300, TOP - 4 * SYS_GAP + 16, "respiro"), BLUE, 2.4);
  const oldBytes = await old.save();

  // ----- nuova versione -----
  const neu = await PDFDocument.create();
  font = await neu.embedFont(StandardFonts.Helvetica);
  bold = await neu.embedFont(StandardFonts.HelveticaBold);
  // p1 identica
  drawPage(neu.addPage([W, H]), font, bold, "Atto I – Scena 1", specs(0), 1);
  // p2 con una nota cambiata nel terzo sistema
  drawPage(neu.addPage([W, H]), font, bold, "Atto I – Scena 2", specs(1), 2, 2);
  // pagina nuova inserita
  drawPage(neu.addPage([W, H]), font, bold, "Atto I – Scena 2bis (nuova)", specs(9), 3);
  // p3 con un sistema nuovo in alto: tutto scende di un sistema
  const s3 = specs(2);
  drawPage(neu.addPage([W, H]), font, bold, "Atto I – Scena 3", [{ seed: 999, bar: 41 }, ...s3.slice(0, 4)], 4);
  // p4 identica
  drawPage(neu.addPage([W, H]), font, bold, "Atto I – Scena 4", specs(3), 5);
  const neuBytes = await neu.save();
  return { old: oldBytes, neu: neuBytes };
}
