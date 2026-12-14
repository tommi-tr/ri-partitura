/** Elaborazione di immagini in scala di grigi: confronto, zone cambiate, allineamento. */

export interface GrayImage {
  data: Uint8ClampedArray;
  w: number;
  h: number;
}

/** Ridimensiona per media d'area a una griglia fissa e restituisce l'"inchiostro" (0 = bianco). */
export function inkGrid(img: GrayImage, gw: number, gh: number): Float32Array {
  const out = new Float32Array(gw * gh);
  const cnt = new Float32Array(gw * gh);
  for (let y = 0; y < img.h; y++) {
    const gy = Math.min(gh - 1, Math.floor((y * gh) / img.h));
    for (let x = 0; x < img.w; x++) {
      const gx = Math.min(gw - 1, Math.floor((x * gw) / img.w));
      out[gy * gw + gx] += 255 - img.data[y * img.w + x];
      cnt[gy * gw + gx]++;
    }
  }
  for (let i = 0; i < out.length; i++) out[i] /= cnt[i] || 1;
  return out;
}

export function correlation(a: Float32Array, b: Float32Array): number {
  const n = a.length;
  let ma = 0,
    mb = 0;
  for (let i = 0; i < n; i++) {
    ma += a[i];
    mb += b[i];
  }
  ma /= n;
  mb /= n;
  let sab = 0,
    saa = 0,
    sbb = 0;
  for (let i = 0; i < n; i++) {
    const da = a[i] - ma,
      db = b[i] - mb;
    sab += da * db;
    saa += da * da;
    sbb += db * db;
  }
  if (saa < 1e-6 && sbb < 1e-6) return 1;
  if (saa < 1e-6 || sbb < 1e-6) return 0;
  return sab / Math.sqrt(saa * sbb);
}

/** Frazione di pixel sensibilmente diversi (le immagini devono avere le stesse dimensioni). */
export function diffFraction(a: GrayImage, b: GrayImage, thr = 64): number {
  if (a.w !== b.w || Math.abs(a.h - b.h) > 2) return 1;
  const h = Math.min(a.h, b.h);
  let n = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < a.w; x++) {
      if (Math.abs(a.data[y * a.w + x] - b.data[y * b.w + x]) > thr) n++;
    }
  }
  return n / (a.w * h);
}

export type PxBox = [number, number, number, number]; // x, y, w, h

/** Componenti connesse su una griglia di celle booleane, restituisce i riquadri in pixel. */
function cellComponents(mask: Uint8Array, cw: number, ch: number, cell: number, dilate: number): PxBox[] {
  // dilatazione
  const dil = new Uint8Array(mask.length);
  for (let y = 0; y < ch; y++)
    for (let x = 0; x < cw; x++) {
      if (!mask[y * cw + x]) continue;
      for (let yy = Math.max(0, y - dilate); yy <= Math.min(ch - 1, y + dilate); yy++)
        for (let xx = Math.max(0, x - dilate); xx <= Math.min(cw - 1, x + dilate); xx++) dil[yy * cw + xx] = 1;
    }
  const seen = new Uint8Array(mask.length);
  const boxes: PxBox[] = [];
  const stack: number[] = [];
  for (let i = 0; i < dil.length; i++) {
    if (!dil[i] || seen[i]) continue;
    let x1 = Infinity,
      y1 = Infinity,
      x2 = -Infinity,
      y2 = -Infinity,
      any = false;
    stack.push(i);
    seen[i] = 1;
    while (stack.length) {
      const k = stack.pop()!;
      const x = k % cw,
        y = (k / cw) | 0;
      if (mask[k]) {
        any = true;
        x1 = Math.min(x1, x);
        y1 = Math.min(y1, y);
        x2 = Math.max(x2, x);
        y2 = Math.max(y2, y);
      }
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx,
            ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= cw || ny >= ch) continue;
          const nk = ny * cw + nx;
          if (dil[nk] && !seen[nk]) {
            seen[nk] = 1;
            stack.push(nk);
          }
        }
    }
    if (any) boxes.push([x1 * cell, y1 * cell, (x2 - x1 + 1) * cell, (y2 - y1 + 1) * cell]);
  }
  return boxes;
}

/** Zone in cui due pagine differiscono. */
export function changeBoxes(a: GrayImage, b: GrayImage): { boxes: PxBox[]; fraction: number } {
  const w = Math.min(a.w, b.w),
    h = Math.min(a.h, b.h);
  const cell = 6;
  const cw = Math.ceil(w / cell),
    ch = Math.ceil(h / cell);
  const counts = new Uint16Array(cw * ch);
  let total = 0;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (Math.abs(a.data[y * a.w + x] - b.data[y * b.w + x]) > 70) {
        counts[((y / cell) | 0) * cw + ((x / cell) | 0)]++;
        total++;
      }
    }
  const mask = new Uint8Array(cw * ch);
  let changedCells = 0;
  for (let i = 0; i < counts.length; i++)
    if (counts[i] >= 3) {
      mask[i] = 1;
      changedCells++;
    }
  return {
    boxes: cellComponents(mask, cw, ch, cell, 2),
    fraction: Math.max(changedCells / (cw * ch), total / (w * h)),
  };
}

function downsample2(img: GrayImage): GrayImage {
  const w = img.w >> 1,
    h = img.h >> 1;
  const out = new Uint8ClampedArray(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = 2 * y * img.w + 2 * x;
      out[y * w + x] = (img.data[i] + img.data[i + 1] + img.data[i + img.w] + img.data[i + img.w + 1]) >> 2;
    }
  return { data: out, w, h };
}

/**
 * Toglie le linee orizzontali lunghe (i righi del pentagramma): sono uguali in tutti i sistemi
 * e confonderebbero l'allineamento. Restano note, testo, stanghette, segni.
 */
export function removeStaffLines(img: GrayImage): GrayImage {
  const out = new Uint8ClampedArray(img.data);
  const minRun = Math.max(20, Math.round(img.w * 0.12));
  for (let y = 0; y < img.h; y++) {
    const row = y * img.w;
    let start = -1;
    for (let x = 0; x <= img.w; x++) {
      const dark = x < img.w && img.data[row + x] < 150;
      if (dark && start < 0) start = x;
      else if (!dark && start >= 0) {
        if (x - start >= minRun) for (let k = start; k < x; k++) out[row + k] = 255;
        start = -1;
      }
    }
  }
  return { data: out, w: img.w, h: img.h };
}

function ncc(old: GrayImage, neu: GrayImage, box: PxBox, tx: number, ty: number, step: number): number {
  const [bx, by, bw, bh] = box;
  let st = 0,
    ss = 0,
    stt = 0,
    sss = 0,
    sts = 0,
    n = 0;
  for (let y = 0; y < bh; y += step) {
    const oy = by + y,
      ny = ty + y;
    if (ny < 0 || ny >= neu.h) continue;
    for (let x = 0; x < bw; x += step) {
      const nx = tx + x;
      if (nx < 0 || nx >= neu.w) continue;
      const t = 255 - old.data[oy * old.w + bx + x];
      const s = 255 - neu.data[ny * neu.w + nx];
      st += t;
      ss += s;
      stt += t * t;
      sss += s * s;
      sts += t * s;
      n++;
    }
  }
  if (n < 20) return -1;
  const vt = stt - (st * st) / n,
    vs = sss - (ss * ss) / n;
  if (vt < 1 || vs < 1) return -1;
  return (sts - (st * ss) / n) / Math.sqrt(vt * vs);
}

function inkVariance(img: GrayImage, box: PxBox): number {
  const [bx, by, bw, bh] = box;
  let s = 0,
    s2 = 0,
    n = 0;
  for (let y = by; y < by + bh; y += 2)
    for (let x = bx; x < bx + bw; x += 2) {
      const v = 255 - img.data[y * img.w + x];
      s += v;
      s2 += v * v;
      n++;
    }
  if (!n) return 0;
  return s2 / n - (s / n) ** 2;
}

function clampBox(b: PxBox, w: number, h: number): PxBox {
  const x = Math.max(0, Math.floor(b[0])),
    y = Math.max(0, Math.floor(b[1]));
  const x2 = Math.min(w, Math.ceil(b[0] + b[2])),
    y2 = Math.min(h, Math.ceil(b[1] + b[3]));
  return [x, y, Math.max(0, x2 - x), Math.max(0, y2 - y)];
}

export interface AlignResult {
  dx: number; // pixel nella pagina nuova
  dy: number;
  score: number;
  confident: boolean;
}

/**
 * Cerca dove è finito nella pagina nuova il contenuto musicale che stava sotto/attorno a un gruppo di appunti.
 * `box` è il riquadro (pixel, pagina vecchia) degli appunti; `expected` è la posizione attesa del suo angolo
 * nella pagina nuova (pixel) se nulla si fosse spostato.
 */
export function alignRegion(
  oldFull: GrayImage,
  newFull: GrayImage,
  box: PxBox,
  expected: [number, number],
): AlignResult {
  const old = removeStaffLines(oldFull),
    neu = removeStaffLines(newFull);
  const H = old.h;
  // Il modello è il contesto musicale attorno agli appunti: almeno un sistema in altezza.
  const cx = box[0] + box[2] / 2,
    cy = box[1] + box[3] / 2;
  let halfW = Math.max(box[2] / 2 + 0.04 * old.w, 0.12 * old.w);
  let halfH = Math.max(box[3] / 2 + 0.02 * H, 0.06 * H);
  let tpl = clampBox([cx - halfW, cy - halfH, 2 * halfW, 2 * halfH], old.w, old.h);
  for (let k = 0; k < 3 && inkVariance(old, tpl) < 600; k++) {
    halfW *= 1.5;
    halfH *= 1.6;
    tpl = clampBox([cx - halfW, cy - halfH, 2 * halfW, 2 * halfH], old.w, old.h);
  }
  if (tpl[2] < 8 || tpl[3] < 8) return { dx: 0, dy: 0, score: 0, confident: false };
  // spostamento atteso del modello
  const ex = Math.round(expected[0] - box[0]),
    ey = Math.round(expected[1] - box[1]);

  // Ricerca grossolana a metà risoluzione
  const o2 = downsample2(old),
    n2 = downsample2(neu);
  const t2: PxBox = [tpl[0] >> 1, tpl[1] >> 1, tpl[2] >> 1, tpl[3] >> 1];
  const maxDy = Math.round(0.35 * n2.h),
    maxDx = Math.round(0.08 * n2.w);
  const lambda = 0.25; // penalità per spostamenti grandi (preferisce il più vicino tra sistemi simili)
  let best = { dx: 0, dy: 0, s: -2, raw: -2 };
  let zero = -2;
  const step = Math.max(1, Math.round(Math.sqrt((t2[2] * t2[3]) / 2500)));
  for (let dy = -maxDy; dy <= maxDy; dy += 2) {
    for (let dx = -maxDx; dx <= maxDx; dx += 2) {
      const s = ncc(o2, n2, t2, t2[0] + (ex >> 1) + dx, t2[1] + (ey >> 1) + dy, step);
      const pen = s - lambda * (Math.abs(dy) / n2.h + Math.abs(dx) / n2.w);
      if (dx === 0 && dy === 0) zero = s;
      if (pen > best.s) best = { dx, dy, s: pen, raw: s };
    }
  }
  // Rifinitura a piena risoluzione
  let fx = best.dx * 2,
    fy = best.dy * 2,
    fs = -2;
  const cx0 = fx,
    cy0 = fy;
  for (let dy = cy0 - 3; dy <= cy0 + 3; dy++)
    for (let dx = cx0 - 3; dx <= cx0 + 3; dx++) {
      const s = ncc(old, neu, tpl, tpl[0] + ex + dx, tpl[1] + ey + dy, 2);
      if (s > fs) {
        fs = s;
        fx = dx;
        fy = dy;
      }
    }
  // Se senza spostamento va già quasi altrettanto bene, non spostiamo.
  if (zero > 0 && zero >= best.raw - 0.015) {
    return { dx: 0, dy: 0, score: zero, confident: zero > 0.55 };
  }
  return { dx: fx, dy: fy, score: fs, confident: fs > 0.6 };
}

/** Estrae l'inchiostro "stampato" confrontando la pagina annotata con quella pulita. */
export function extractInk(
  annotated: ImageData,
  clean: ImageData,
): { boxes: PxBox[]; rgba: ImageData } | null {
  if (annotated.width !== clean.width || Math.abs(annotated.height - clean.height) > 2) return null;
  const w = annotated.width,
    h = Math.min(annotated.height, clean.height);
  const rgba = new ImageData(w, h);
  const cell = 5;
  const cw = Math.ceil(w / cell),
    ch = Math.ceil(h / cell);
  const counts = new Uint16Array(cw * ch);
  const A = annotated.data,
    C = clean.data,
    O = rgba.data;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const d = Math.abs(A[i] - C[i]) + Math.abs(A[i + 1] - C[i + 1]) + Math.abs(A[i + 2] - C[i + 2]);
      if (d > 45) {
        O[i] = A[i];
        O[i + 1] = A[i + 1];
        O[i + 2] = A[i + 2];
        O[i + 3] = Math.min(255, (d - 45) * 3);
        if (d > 90) counts[((y / cell) | 0) * cw + ((x / cell) | 0)]++;
      }
    }
  const mask = new Uint8Array(cw * ch);
  for (let i = 0; i < counts.length; i++) if (counts[i] >= 2) mask[i] = 1;
  const boxes = cellComponents(mask, cw, ch, cell, 3).map((b) => {
    // margine per includere l'antialiasing
    return clampBox([b[0] - 3, b[1] - 3, b[2] + 6, b[3] + 6], w, h);
  });
  return { boxes, rgba };
}
