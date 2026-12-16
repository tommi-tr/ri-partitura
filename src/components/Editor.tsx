import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from "react";
import {
  AlertTriangle,
  Ban,
  Check,
  ChevronLeft,
  ChevronRight,
  Eye,
  Hand,
  Layers,
  Loader2,
  MousePointer2,
  Redo2,
  RotateCcw,
  SquareDashed,
  Undo2,
  Wand2,
  ZoomIn,
  ZoomOut,
  Columns2,
  History,
  LayoutGrid,
  CheckCircle2,
  Download,
  Maximize,
  MoveHorizontal,
  PanelRightClose,
  PanelRightOpen,
} from "lucide-react";
import type { Offset, PagePlan, Rect } from "../types";
import { autoAlign, planForPair, refDoc, type Project } from "../lib/analyze";
import { getSprites, type Sprite } from "../lib/sprites";
import { mapRect } from "../lib/geometry";
import { renderPage, vpRect, type PDFPageProxy } from "../lib/pdfjs";
import { statusLabel } from "./Review";
import { usePref } from "../lib/prefs";

type View = "old" | "new" | "overlay" | "side";
type Tool = "select" | "pan";
type Zoom = { fit: "page" | "width" | null; factor: number };

interface Props {
  project: Project;
  plans: PagePlan[];
  index: number;
  onChangePlan: (plan: PagePlan) => void;
  onNavigate: (newIndex: number) => void;
  onClose: () => void;
  onExport: () => void;
}

interface Snapshot {
  offsets: Record<string, Offset>;
  excluded: Record<string, boolean>;
}

const MAX_RENDER_W = 2600;

async function canvasToUrl(c: HTMLCanvasElement, type = "image/png") {
  const b = await new Promise<Blob | null>((r) => c.toBlob(r, type, 0.92));
  return b ? URL.createObjectURL(b) : "";
}

/** Colora di rosso l'inchiostro della pagina vecchia, per il confronto in trasparenza. */
function tintRed(src: HTMLCanvasElement): HTMLCanvasElement {
  const ctx = src.getContext("2d", { willReadFrequently: true })!;
  const img = ctx.getImageData(0, 0, src.width, src.height);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const g = (d[i] + d[i + 1] + d[i + 2]) / 3;
    d[i] = 230;
    d[i + 1] = 30;
    d[i + 2] = 60;
    d[i + 3] = 255 - g;
  }
  const out = document.createElement("canvas");
  out.width = src.width;
  out.height = src.height;
  out.getContext("2d")!.putImageData(img, 0, 0);
  return out;
}

export function Editor({ project, plans, index, onChangePlan, onNavigate, onClose, onExport }: Props) {
  const plan = plans[index];
  const nm = project.newMeta[index];
  const om = plan.oldIndex !== null ? project.oldMeta[plan.oldIndex] : null;
  const items = useMemo(() => (plan.oldIndex !== null ? project.items[plan.oldIndex] : []), [project, plan.oldIndex]);

  // Impostazioni di visualizzazione: restano uguali passando da una pagina all'altra
  const [view, setView] = usePref<View>("view", "overlay");
  const [tool, setTool] = usePref<Tool>("tool", "select");
  const [showChanges, setShowChanges] = usePref("showChanges", true);
  const [overlayOpacity, setOverlayOpacity] = usePref("overlayOpacity", 0.55);
  const [zoom, setZoom] = usePref<Zoom>("zoom", { fit: "width", factor: 1 });
  const [sideOpen, setSideOpen] = usePref("sideOpen", true);
  const [stageW, setStageW] = useState(800);
  const [stageH, setStageH] = useState(800);
  const [bgUrl, setBgUrl] = useState<string>();
  const [oldUrl, setOldUrl] = useState<string>();
  const [oldAnnUrl, setOldAnnUrl] = useState<string>();
  const [sprites, setSprites] = useState<Record<string, Sprite>>({});
  const [loadingSprites, setLoadingSprites] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [drag, setDrag] = useState<{ dx: number; dy: number } | null>(null);
  const [marquee, setMarquee] = useState<[number, number, number, number] | null>(null);
  const [busy, setBusy] = useState<string>();
  const [history, setHistory] = useState<{ stack: Snapshot[]; pos: number }>({
    stack: [{ offsets: plan.offsets, excluded: plan.excluded }],
    pos: 0,
  });
  const scroller = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const pageRef = useRef<PDFPageProxy | null>(null);
  const [vpTick, setVpTick] = useState(0);

  // reset quando si cambia pagina
  useEffect(() => {
    setSelected(new Set());
    setHistory({ stack: [{ offsets: plan.offsets, excluded: plan.excluded }], pos: 0 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, plan.oldIndex]);

  // larghezza disponibile
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const measure = () => {
      setStageW(el.clientWidth);
      setStageH(el.clientHeight);
    };
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    measure();
    return () => ro.disconnect();
  }, []);

  // Se la pagina non ha una corrispondente vecchia si vede solo la nuova, ma la preferenza resta
  const effView: View = om === null ? "new" : view;
  const side = effView === "side";
  const oldOnly = effView === "old"; // solo consultazione: gli appunti sono già disegnati sulla pagina
  const effShowChanges = showChanges && plan.changes.length > 0;
  // larghezza che riempie lo spazio / larghezza che fa stare tutta la pagina in altezza
  const widthFit = Math.max(200, side ? stageW / 2 - 28 : Math.min(stageW - 32, 1100));
  const pageFit = Math.max(
    160,
    Math.min(widthFit, ((stageH - 40 - (side ? 26 : 0)) / nm.height) * nm.width),
  );
  const cssW = zoom.fit === "page" ? pageFit : zoom.fit === "width" ? widthFit : widthFit * zoom.factor;
  const zoomBy = (k: number) =>
    setZoom({ fit: null, factor: Math.min(4, Math.max(0.25, (cssW / widthFit) * k)) });
  // zoom con Ctrl + rotella (o pizzico sul trackpad), centrato sul puntatore; la rotella da sola scorre la pagina
  const zoomState = useRef({ cssW: 0, widthFit: 0 });
  zoomState.current = { cssW, widthFit };
  const pendingScroll = useRef<{ left: number; top: number } | null>(null);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault(); // niente zoom dell'intera pagina del browser
      const { cssW: cur, widthFit: wf } = zoomState.current;
      const k = Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0025));
      const next = Math.min(4 * wf, Math.max(0.25 * wf, cur * k));
      if (Math.abs(next - cur) < 0.5) return;
      const r = el.getBoundingClientRect();
      const mx = e.clientX - r.left,
        my = e.clientY - r.top;
      const ratio = next / cur;
      pendingScroll.current = {
        left: (el.scrollLeft + mx) * ratio - mx,
        top: (el.scrollTop + my) * ratio - my,
      };
      setZoom({ fit: null, factor: next / wf });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useLayoutEffect(() => {
    const p = pendingScroll.current;
    const el = scroller.current;
    if (p && el) {
      el.scrollLeft = p.left;
      el.scrollTop = p.top;
      pendingScroll.current = null;
    }
  }, [cssW]);
  const zoomPct = Math.round((cssW / (nm.width * (96 / 72))) * 100);
  const scale = cssW / nm.width; // px CSS per unità PDF
  const cssH = nm.height * scale;

  // pagina nuova
  useEffect(() => {
    let alive = true;
    (async () => {
      const page = await project.newDoc.getPage(index + 1);
      pageRef.current = page;
      setVpTick((t) => t + 1);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const s = Math.min(scale * dpr, MAX_RENDER_W / nm.width);
      const c = await renderPage(page, { scale: s, annotations: false });
      const url = await canvasToUrl(c, "image/jpeg");
      if (alive) setBgUrl((old) => (old && URL.revokeObjectURL(old), url));
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project, index, Math.round(scale * 20)]);

  // pagina vecchia (in trasparenza / affiancata)
  useEffect(() => {
    if (plan.oldIndex === null || effView === "new") return;
    let alive = true;
    (async () => {
      const oi = plan.oldIndex!;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (effView === "overlay") {
        const doc = refDoc(project, oi);
        const page = await doc.getPage(oi + 1);
        const s = Math.min((cssW / project.oldMeta[oi].width) * dpr, MAX_RENDER_W / project.oldMeta[oi].width);
        const c = await renderPage(page, { scale: s, annotations: false });
        const url = await canvasToUrl(tintRed(c));
        if (alive) setOldUrl((o) => (o && URL.revokeObjectURL(o), url));
      } else {
        const page = await project.oldDoc.getPage(oi + 1);
        const s = Math.min((cssW / project.oldMeta[oi].width) * dpr, MAX_RENDER_W / project.oldMeta[oi].width);
        const c = await renderPage(page, { scale: s, annotations: true });
        const url = await canvasToUrl(c, "image/jpeg");
        if (alive) setOldAnnUrl((o) => (o && URL.revokeObjectURL(o), url));
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project, plan.oldIndex, effView, Math.round(cssW / 20)]);

  // immagini degli appunti
  useEffect(() => {
    if (plan.oldIndex === null) {
      setSprites({});
      return;
    }
    let alive = true;
    setLoadingSprites(true);
    getSprites(project, plan.oldIndex)
      .then((s) => alive && setSprites(s))
      .finally(() => alive && setLoadingSprites(false));
    return () => {
      alive = false;
    };
  }, [project, plan.oldIndex]);

  // ---------- geometria ----------
  const vp = useMemo(() => {
    const page = pageRef.current;
    return page ? page.getViewport({ scale }) : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scale, vpTick]);

  const boxOf = useCallback(
    (rect: Rect, off?: Offset): [number, number, number, number] | null => {
      if (!vp || !om) return null;
      const r = vpRect(vp, mapRect(rect, om.view, nm.view, off));
      return [r[0], r[1], r[2] - r[0], r[3] - r[1]];
    },
    [vp, om, nm],
  );

  const pxToPdf = useCallback(
    (dx: number, dy: number): Offset => {
      if (!vp) return { dx: 0, dy: 0 };
      const a = vp.convertToPdfPoint(0, 0);
      const b = vp.convertToPdfPoint(dx, dy);
      return { dx: b[0] - a[0], dy: b[1] - a[1] };
    },
    [vp],
  );

  const itemBoxes = useMemo(() => {
    const m: Record<string, [number, number, number, number]> = {};
    for (const it of items) {
      const b = boxOf(sprites[it.id]?.rect ?? it.rect, plan.offsets[it.id]);
      if (b) m[it.id] = b;
    }
    return m;
  }, [items, sprites, plan.offsets, boxOf]);

  // ---------- modifiche con cronologia ----------
  const commit = useCallback(
    (snap: Snapshot, extra?: Partial<PagePlan>) => {
      onChangePlan({ ...plan, ...snap, ...extra });
      setHistory((h) => {
        const stack = h.stack.slice(0, h.pos + 1);
        stack.push(snap);
        return { stack: stack.slice(-80), pos: Math.min(stack.length, 80) - 1 };
      });
    },
    [plan, onChangePlan],
  );

  const moveSelected = useCallback(
    (d: Offset) => {
      if (!selected.size) return;
      const offsets = { ...plan.offsets };
      const uncertain = { ...plan.uncertain };
      for (const id of selected) {
        const o = offsets[id] ?? { dx: 0, dy: 0 };
        offsets[id] = { dx: o.dx + d.dx, dy: o.dy + d.dy };
        delete uncertain[id];
      }
      commit({ offsets, excluded: plan.excluded }, { uncertain });
    },
    [selected, plan, commit],
  );

  const toggleExclude = useCallback(() => {
    const ids = selected.size ? [...selected] : [];
    if (!ids.length) return;
    const allExcluded = ids.every((id) => plan.excluded[id]);
    const excluded = { ...plan.excluded };
    for (const id of ids) {
      if (allExcluded) delete excluded[id];
      else excluded[id] = true;
    }
    commit({ offsets: plan.offsets, excluded });
  }, [selected, plan, commit]);

  const undo = useCallback(() => {
    if (history.pos <= 0) return;
    const pos = history.pos - 1;
    setHistory({ ...history, pos });
    onChangePlan({ ...plan, ...history.stack[pos] });
  }, [history, plan, onChangePlan]);

  const redo = useCallback(() => {
    if (history.pos >= history.stack.length - 1) return;
    const pos = history.pos + 1;
    setHistory({ ...history, pos });
    onChangePlan({ ...plan, ...history.stack[pos] });
  }, [history, plan, onChangePlan]);

  const resetPositions = () => {
    const ids = selected.size ? selected : new Set(items.map((i) => i.id));
    const offsets = { ...plan.offsets };
    for (const id of ids) delete offsets[id];
    commit({ offsets, excluded: plan.excluded });
  };

  const runAutoAlign = async () => {
    if (plan.oldIndex === null) return;
    setBusy("Cerco dove si è spostata la musica…");
    try {
      const ids = selected.size ? selected : undefined;
      const res = await autoAlign(project, plan.oldIndex, index, ids);
      const offsets = { ...plan.offsets, ...res.offsets };
      const uncertain = { ...plan.uncertain };
      for (const id of Object.keys(res.offsets)) delete uncertain[id];
      Object.assign(uncertain, res.uncertain);
      commit({ offsets, excluded: plan.excluded }, { uncertain });
    } finally {
      setBusy(undefined);
    }
  };

  const changeSource = async (v: string) => {
    const oldIndex = v === "" ? null : Number(v);
    setBusy("Preparo la pagina…");
    try {
      const np = await planForPair(project, index, oldIndex);
      np.keepOldAsReference = plan.keepOldAsReference;
      onChangePlan(np);
    } finally {
      setBusy(undefined);
    }
  };

  const [hintSeen, setHintSeen] = usePref("hintSeen", false);
  const [allDone, setAllDone] = useState(false);
  const toggleReviewed = () => {
    const reviewed = !plan.reviewed;
    onChangePlan({ ...plan, reviewed });
    const othersTodo = plans.some((p) => p.newIndex !== index && p.status !== "identical" && !p.reviewed);
    setAllDone(reviewed && !othersTodo);
  };

  // ---------- tastiera ----------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest("select, input")) return;
      const mod = e.metaKey || e.ctrlKey;
      const step = e.shiftKey ? 6 : 1;
      if (e.key === "Escape") {
        if (selected.size) setSelected(new Set());
        else onClose();
      } else if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if (mod && e.key.toLowerCase() === "y") {
        e.preventDefault();
        redo();
      } else if (mod && e.key.toLowerCase() === "a") {
        e.preventDefault();
        setSelected(new Set(items.map((i) => i.id)));
      } else if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        toggleExclude();
      } else if (e.key.startsWith("Arrow") && selected.size) {
        e.preventDefault();
        const px = { ArrowUp: [0, -step], ArrowDown: [0, step], ArrowLeft: [-step, 0], ArrowRight: [step, 0] }[
          e.key
        ] as [number, number];
        moveSelected(pxToPdf(px[0], px[1]));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selected, items, undo, redo, toggleExclude, moveSelected, pxToPdf, onClose]);

  // ---------- puntatore ----------
  const gesture = useRef<
    | { kind: "drag"; x: number; y: number; id: number }
    | { kind: "marquee"; x: number; y: number; additive: boolean; id: number }
    | null
  >(null);

  const localPoint = (e: RPointerEvent) => {
    const r = stage.current!.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top] as [number, number];
  };

  const hitItem = (x: number, y: number) => {
    // l'elemento più piccolo sotto il puntatore
    let best: string | null = null,
      area = Infinity;
    for (const it of items) {
      const b = itemBoxes[it.id];
      if (!b) continue;
      const pad = 4;
      if (x >= b[0] - pad && x <= b[0] + b[2] + pad && y >= b[1] - pad && y <= b[1] + b[3] + pad) {
        if (b[2] * b[3] < area) {
          area = b[2] * b[3];
          best = it.id;
        }
      }
    }
    return best;
  };

  const onPointerDown = (e: RPointerEvent) => {
    if (oldOnly) return;
    if (e.button !== 0 && e.pointerType === "mouse") return;
    const [x, y] = localPoint(e);
    const hit = hitItem(x, y);
    const additive = e.shiftKey || e.metaKey || e.ctrlKey;
    if (hit) {
      e.preventDefault();
      let sel = selected;
      if (additive) {
        sel = new Set(selected);
        if (sel.has(hit)) sel.delete(hit);
        else sel.add(hit);
      } else if (!selected.has(hit)) {
        sel = new Set([hit]);
      }
      setSelected(sel);
      if (sel.has(hit)) {
        gesture.current = { kind: "drag", x, y, id: e.pointerId };
        stage.current!.setPointerCapture(e.pointerId);
      }
    } else if (tool === "select") {
      e.preventDefault();
      gesture.current = { kind: "marquee", x, y, additive, id: e.pointerId };
      stage.current!.setPointerCapture(e.pointerId);
      setMarquee([x, y, 0, 0]);
      if (!additive) setSelected(new Set());
    }
  };

  const onPointerMove = (e: RPointerEvent) => {
    const g = gesture.current;
    if (!g || g.id !== e.pointerId) return;
    const [x, y] = localPoint(e);
    if (g.kind === "drag") setDrag({ dx: x - g.x, dy: y - g.y });
    else setMarquee([Math.min(g.x, x), Math.min(g.y, y), Math.abs(x - g.x), Math.abs(y - g.y)]);
  };

  const onPointerUp = (e: RPointerEvent) => {
    const g = gesture.current;
    if (!g || g.id !== e.pointerId) return;
    gesture.current = null;
    if (g.kind === "drag") {
      if (drag && (Math.abs(drag.dx) > 1 || Math.abs(drag.dy) > 1)) moveSelected(pxToPdf(drag.dx, drag.dy));
      setDrag(null);
    } else if (marquee) {
      const [mx, my, mw, mh] = marquee;
      if (mw > 3 || mh > 3) {
        const sel = new Set(g.additive ? selected : []);
        for (const it of items) {
          const b = itemBoxes[it.id];
          if (b && b[0] < mx + mw && b[0] + b[2] > mx && b[1] < my + mh && b[1] + b[3] > my) sel.add(it.id);
        }
        setSelected(sel);
      }
      setMarquee(null);
    }
  };

  // ---------- rendering ----------
  const idx = plans.findIndex((p) => p.newIndex === index);
  const prev = idx > 0 ? plans[idx - 1].newIndex : null;
  const next = idx < plans.length - 1 ? plans[idx + 1].newIndex : null;
  const nSel = selected.size;
  const selExcluded = nSel > 0 && [...selected].every((id) => plan.excluded[id]);
  const uncertainCount = items.filter((i) => plan.uncertain[i.id] && !plan.excluded[i.id]).length;

  return (
    <div className="editor">
      <header className="ed-head">
        <div className="ed-head-l">
          <button
            className="btn back-btn"
            onClick={onClose}
            title="Torna all'elenco di tutte le pagine (le modifiche si salvano da sole)"
          >
            <LayoutGrid size={17} /> <span className="hide-sm">Pagine</span>
          </button>
        </div>
        <div className="ed-head-c">
          <span className={`status-hero b-${plan.status}`}>{statusLabel(plan)}</span>
          {plan.oldIndex !== null && plan.oldIndex !== index && (
            <span className="muted ed-was">corrisponde alla vecchia p. {plan.oldIndex + 1}</span>
          )}
        </div>
        <div className="ed-head-r">
          {plan.status !== "identical" && (
            <button
              className={`review-toggle ${plan.reviewed ? "on" : ""}`}
              onClick={toggleReviewed}
              title={plan.reviewed ? "Segna di nuovo come da controllare" : "Segna questa pagina come controllata"}
            >
              <span className="rt-box">{plan.reviewed && <Check size={13} strokeWidth={3} />}</span>
              <span>Controllata</span>
            </button>
          )}
          <nav className="pager" aria-label="Pagine">
            <button disabled={prev === null} onClick={() => prev !== null && onNavigate(prev)} title="Pagina precedente">
              <ChevronLeft size={19} />
            </button>
            <span className="pager-label">
              Pagina <b>{index + 1}</b> <span className="muted">di {plans.length}</span>
            </span>
            <button disabled={next === null} onClick={() => next !== null && onNavigate(next)} title="Pagina successiva">
              <ChevronRight size={19} />
            </button>
          </nav>
        </div>
      </header>
      {allDone && (
        <div className="done-bar">
          <CheckCircle2 size={20} />
          <span>
            <b>Hai controllato tutte le pagine cambiate.</b> Ora puoi scaricare la partitura con i tuoi appunti.
          </span>
          <button className="btn primary small" onClick={onExport}>
            <Download size={16} /> Scarica il PDF
          </button>
          <button className="btn small ghost" onClick={() => setAllDone(false)}>
            Continua a guardare
          </button>
        </div>
      )}
      {!hintSeen && items.length > 0 && (
        <div className="hint-bar">
          <MousePointer2 size={18} />
          <span>
            <b>Per spostare gli appunti:</b> trascina un rettangolo attorno a quelli che vuoi spostare (diventano
            viola), poi trascinali col dito o col mouse. Usa la <Hand size={14} /> per scorrere la pagina.
          </span>
          <button className="btn small" onClick={() => setHintSeen(true)}>
            Ho capito
          </button>
        </div>
      )}

      <div className="ed-toolbar">
        <div className="seg">
          <button
            className={effView === "old" ? "on" : ""}
            disabled={plan.oldIndex === null}
            onClick={() => setView("old")}
            title="Solo la pagina vecchia, con i tuoi appunti"
          >
            <History size={16} /> <span>Vecchia</span>
          </button>
          <button className={effView === "new" ? "on" : ""} onClick={() => setView("new")} title="Solo la pagina nuova">
            <Eye size={16} /> <span>Nuova</span>
          </button>
          <button
            className={effView === "overlay" ? "on" : ""}
            disabled={plan.oldIndex === null}
            onClick={() => setView("overlay")}
            title="La pagina vecchia in rosso, in trasparenza"
          >
            <Layers size={16} /> <span>Sovrapposta</span>
          </button>
          <button
            className={effView === "side" ? "on" : ""}
            disabled={plan.oldIndex === null}
            onClick={() => setView("side")}
            title="Vecchia con appunti e nuova affiancate"
          >
            <Columns2 size={16} /> <span>Affiancate</span>
          </button>
        </div>
        {effView === "overlay" && (
          <input
            className="opacity"
            type="range"
            min={0.1}
            max={1}
            step={0.05}
            value={overlayOpacity}
            onChange={(e) => setOverlayOpacity(Number(e.target.value))}
            title="Trasparenza della pagina vecchia"
          />
        )}
        <button
          className={`tbtn ${effShowChanges ? "on" : ""}`}
          onClick={() => setShowChanges(!showChanges)}
          disabled={!plan.changes.length || oldOnly}
          title="Evidenzia le zone cambiate"
        >
          <SquareDashed size={16} /> <span>Zone cambiate</span>
        </button>
        <div className="sep" />
        <div className="seg">
          <button className={tool === "select" ? "on" : ""} onClick={() => setTool("select")} title="Seleziona trascinando un rettangolo">
            <MousePointer2 size={16} />
          </button>
          <button className={tool === "pan" ? "on" : ""} onClick={() => setTool("pan")} title="Scorri la pagina col dito">
            <Hand size={16} />
          </button>
        </div>
        <div className="seg">
          <button
            className={zoom.fit === "page" ? "on" : ""}
            onClick={() => setZoom({ fit: "page", factor: 1 })}
            title="Adatta pagina: tutta la pagina sullo schermo"
          >
            <Maximize size={16} /> <span>Pagina</span>
          </button>
          <button
            className={zoom.fit === "width" ? "on" : ""}
            onClick={() => setZoom({ fit: "width", factor: 1 })}
            title="Adatta larghezza"
          >
            <MoveHorizontal size={16} /> <span>Larghezza</span>
          </button>
        </div>
        <button className="tbtn" onClick={() => zoomBy(1 / 1.25)} title="Riduci">
          <ZoomOut size={16} />
        </button>
        <span className="zoom-label">{zoomPct}%</span>
        <button className="tbtn" onClick={() => zoomBy(1.25)} title="Ingrandisci">
          <ZoomIn size={16} />
        </button>
        <div className="sep" />
        <button className="tbtn" onClick={undo} disabled={history.pos <= 0} title="Annulla (Ctrl+Z)">
          <Undo2 size={16} />
        </button>
        <button className="tbtn" onClick={redo} disabled={history.pos >= history.stack.length - 1} title="Ripeti">
          <Redo2 size={16} />
        </button>
        <div className="spacer" />
        <button
          className="tbtn"
          onClick={() => setSideOpen(!sideOpen)}
          title={sideOpen ? "Nascondi il pannello laterale" : "Mostra il pannello laterale"}
        >
          {sideOpen ? <PanelRightClose size={17} /> : <PanelRightOpen size={17} />}
          <span>Pannello</span>
        </button>
      </div>

      <div className="ed-body">
        <div className={`ed-scroller tool-${tool}`} ref={scroller}>
          <div className={`ed-pages ${side ? "side" : ""}`}>
            {side && (
              <div className="ed-oldpage" style={{ width: cssW }}>
                <div className="ed-caption">Versione vecchia (p. {plan.oldIndex! + 1}) con i tuoi appunti</div>
                {oldAnnUrl ? <img src={oldAnnUrl} alt="" draggable={false} style={{ width: cssW }} /> : <div className="thumb-skeleton" style={{ width: cssW, aspectRatio: `${om!.width / om!.height}` }} />}
              </div>
            )}
            <div>
              {side && <div className="ed-caption">Versione nuova: sposta qui gli appunti</div>}
              {oldOnly && (
                <div className="ed-caption">
                  Versione vecchia (p. {plan.oldIndex! + 1}) con i tuoi appunti: solo da guardare. Per spostarli passa a
                  Nuova o Sovrapposta.
                </div>
              )}
              <div
                className="ed-stage"
                ref={stage}
                style={{ width: cssW, height: cssH, touchAction: tool === "select" && !oldOnly ? "none" : "pan-x pan-y pinch-zoom" }}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={onPointerUp}
              >
                {oldOnly ? (
                  oldAnnUrl ? (
                    <img className="ed-bg" src={oldAnnUrl} alt="" draggable={false} />
                  ) : (
                    <div className="thumb-skeleton" style={{ position: "absolute", inset: 0 }} />
                  )
                ) : (
                  bgUrl && <img className="ed-bg" src={bgUrl} alt="" draggable={false} />
                )}
                {effView === "overlay" && oldUrl && (
                  <img className="ed-overlay" src={oldUrl} alt="" draggable={false} style={{ opacity: overlayOpacity }} />
                )}
                {effShowChanges &&
                  !oldOnly &&
                  vp &&
                  plan.changes.map((r, k) => {
                    const b = vpRect(vp, r);
                    return (
                      <div
                        key={k}
                        className="ed-change"
                        style={{ left: b[0] - 3, top: b[1] - 3, width: b[2] - b[0] + 6, height: b[3] - b[1] + 6 }}
                      />
                    );
                  })}
                {!oldOnly &&
                  items.map((it) => {
                  const b = itemBoxes[it.id];
                  const s = sprites[it.id];
                  if (!b) return null;
                  const isSel = selected.has(it.id);
                  const t = isSel && drag ? `translate(${drag.dx}px, ${drag.dy}px)` : undefined;
                  return (
                    <div
                      key={it.id}
                      className={`ed-item ${isSel ? "sel" : ""} ${plan.excluded[it.id] ? "excl" : ""} ${
                        plan.uncertain[it.id] && !plan.excluded[it.id] ? "unc" : ""
                      }`}
                      style={{ left: b[0], top: b[1], width: b[2], height: b[3], transform: t }}
                    >
                      {s ? <img src={s.url} alt="" draggable={false} /> : <div className="ed-item-ph" />}
                    </div>
                  );
                })}
                {marquee && (
                  <div
                    className="ed-marquee"
                    style={{ left: marquee[0], top: marquee[1], width: marquee[2], height: marquee[3] }}
                  />
                )}
              </div>
            </div>
          </div>
        </div>

        {sideOpen && (
        <aside className="ed-side">
          <div className="ed-panel">
            <label className="source-field">
              <span>Appunti presi dalla pagina vecchia</span>
              <select value={plan.oldIndex ?? ""} onChange={(e) => changeSource(e.target.value)}>
                <option value="">nessuna pagina</option>
                {project.oldMeta.map((m) => (
                  <option key={m.index} value={m.index}>
                    vecchia p. {m.index + 1}
                    {m.index === plan.autoOldIndex ? " (automatico)" : ""}
                    {project.items[m.index].length ? ` · ${project.items[m.index].length} appunti` : ""}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="ed-panel">
            <h4>Appunti su questa pagina</h4>
            {plan.oldIndex === null ? (
              <p className="muted">
                Questa pagina non ha una pagina corrispondente nella versione vecchia. Se pensi che ci sia, sceglila in
                alto in "Appunti presi da".
              </p>
            ) : items.length === 0 ? (
              <p className="muted">Sulla pagina vecchia {plan.oldIndex + 1} non c'erano appunti.</p>
            ) : (
              <>
                <p className="ed-count">
                  {items.length - items.filter((i) => plan.excluded[i.id]).length} di {items.length} verranno
                  trasferiti
                  {loadingSprites && <Loader2 size={14} className="spin" />}
                </p>
                {uncertainCount > 0 && (
                  <p className="warn-text small">
                    <AlertTriangle size={14} /> {uncertainCount} in giallo: posizione da verificare
                  </p>
                )}
                <div className="ed-actions">
                  <button className="btn small" onClick={() => setSelected(new Set(items.map((i) => i.id)))}>
                    Seleziona tutti
                  </button>
                  <button className="btn small action" onClick={runAutoAlign} disabled={!!busy}>
                    <Wand2 size={15} />
                    <span>
                      <b>Segui la musica</b>
                      <small>
                        Cerca dove si è spostata la musica nella nuova pagina e ci porta{" "}
                        {nSel ? "gli appunti selezionati" : "tutti gli appunti"}.
                      </small>
                    </span>
                  </button>
                  <button className="btn small action" onClick={resetPositions}>
                    <RotateCcw size={15} />
                    <span>
                      <b>Come nella pagina vecchia</b>
                      <small>
                        Rimette {nSel ? "gli appunti selezionati" : "tutti gli appunti"} esattamente nel punto in cui
                        erano sulla pagina vecchia, annullando gli spostamenti.
                      </small>
                    </span>
                  </button>
                  <button className="btn small" onClick={toggleExclude} disabled={!nSel}>
                    <Ban size={15} /> {selExcluded ? "Trasferisci di nuovo" : "Non trasferire"}{" "}
                    {nSel ? `(${nSel})` : ""}
                  </button>
                </div>
              </>
            )}
            {busy && (
              <p className="muted small">
                <Loader2 size={14} className="spin" /> {busy}
              </p>
            )}
          </div>

          {plan.oldIndex !== null && (
            <div className="ed-panel">
              <label className="check">
                <input
                  type="checkbox"
                  checked={plan.keepOldAsReference}
                  onChange={(e) => onChangePlan({ ...plan, keepOldAsReference: e.target.checked })}
                />
                Aggiungi la vecchia pagina annotata subito dopo questa, come riferimento
              </label>
              {plan.status === "identical" && (
                <label className="check">
                  <input
                    type="checkbox"
                    checked={plan.useOldPage}
                    onChange={(e) => onChangePlan({ ...plan, useOldPage: e.target.checked })}
                  />
                  Usa direttamente la pagina vecchia (utile se gli appunti erano "stampati")
                </label>
              )}
            </div>
          )}

          <div className="ed-panel tips">
            <h4>Come si fa</h4>
            <ul>
              <li>
                <b>Trascina un rettangolo</b> per selezionare un gruppo di appunti, poi trascinali dove servono.
              </li>
              <li>
                <b>Tocca</b> un appunto per selezionarlo; con <kbd>Shift</kbd> ne aggiungi altri.
              </li>
              <li>
                <b>Frecce</b> della tastiera per spostamenti fini (<kbd>Shift</kbd> = più veloce).
              </li>
              <li>
                Vista <b>Sovrapposta</b>: in rosso la vecchia versione. Dove nero e rosso non coincidono, la musica
                è cambiata.
              </li>
              <li>
                Sul tablet usa la <Hand size={13} /> per scorrere col dito.
              </li>
            </ul>
          </div>
        </aside>
        )}
      </div>
    </div>
  );
}
