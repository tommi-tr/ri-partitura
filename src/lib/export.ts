import { PDFArray, PDFDict, PDFName, PDFObjectCopier, type PDFDocument } from "pdf-lib";
import type { ExportOptions, PagePlan } from "../types";
import type { Project } from "./analyze";
import { addChangeBox, addImageStamp, addStickyNote, copyAnnotation, loadLib, makeTransform } from "./annotations";
import { mapRect } from "./geometry";

const ORANGE: [number, number, number] = [0.96, 0.45, 0.05];
const BLUE: [number, number, number] = [0.2, 0.45, 0.95];
const GREY: [number, number, number] = [0.5, 0.5, 0.55];

/** Toglie il riferimento /P alle annotazioni: evita che copiando una pagina si copi due volte. */
function stripPageRefs(doc: PDFDocument) {
  for (const page of doc.getPages()) {
    const a = page.node.lookup(PDFName.of("Annots"));
    if (!(a instanceof PDFArray)) continue;
    for (let i = 0; i < a.size(); i++) {
      const d = a.lookup(i);
      if (d instanceof PDFDict) d.delete(PDFName.of("P"));
    }
  }
}

export function activeItems(p: Project, plan: PagePlan) {
  if (plan.oldIndex === null) return [];
  return (p.items[plan.oldIndex] ?? []).filter((it) => !plan.excluded[it.id]);
}

export async function buildOutput(
  p: Project,
  opts: ExportOptions,
  progress?: (f: number) => void,
): Promise<Uint8Array> {
  const out = await loadLib(p.newFile.bytes);
  const old = await loadLib(p.oldFile.bytes);
  stripPageRefs(old);
  const copier = PDFObjectCopier.for(old.context, out.context);
  const newPages = out.getPages();

  // Pagine da inserire: [posizione dopo la pagina nuova j, indice pagina vecchia, testo nota]
  const inserts: { after: number; old: number; note: string; replace?: boolean }[] = [];

  for (let j = 0; j < p.plans.length; j++) {
    progress?.(j / p.plans.length);
    const plan = p.plans[j];
    const page = newPages[j];
    const nm = p.newMeta[j];

    if (plan.useOldPage && plan.oldIndex !== null) {
      inserts.push({ after: j, old: plan.oldIndex, note: "", replace: true });
      continue;
    }

    if (plan.oldIndex !== null) {
      const om = p.oldMeta[plan.oldIndex];
      for (const it of activeItems(p, plan)) {
        const off = plan.offsets[it.id] ?? { dx: 0, dy: 0 };
        if (it.kind === "annot" && it.annotIndex !== undefined) {
          copyAnnotation(old, plan.oldIndex, it.annotIndex, out, page, copier, makeTransform(om.view, nm.view, off));
        } else if (it.kind === "ink" && it.png) {
          await addImageStamp(out, page, it.png, mapRect(it.rect, om.view, nm.view, off), "Appunti");
        }
      }
    }

    if (plan.status === "modified") {
      if (opts.highlightChanges && !plan.rewritten) {
        for (const r of plan.changes) addChangeBox(out, page, r, "Cambiato rispetto alla versione precedente");
      }
      if (opts.addStickyNotes) {
        const n = activeItems(p, plan).length;
        const parts = [
          plan.rewritten
            ? "Questa pagina è stata riscritta in gran parte rispetto alla versione precedente."
            : `Pagina modificata rispetto alla versione precedente (${plan.changes.length} zone evidenziate).`,
          plan.oldIndex !== null ? `Corrisponde alla vecchia pagina ${plan.oldIndex + 1}.` : "",
          n ? `${n} appunti trasferiti: controlla che siano al posto giusto.` : "",
        ];
        addStickyNote(out, page, parts.filter(Boolean).join(" "), ORANGE);
      }
      if (opts.keepOldForModified || plan.keepOldAsReference) {
        if (plan.oldIndex !== null)
          inserts.push({
            after: j,
            old: plan.oldIndex,
            note: `Versione PRECEDENTE della pagina, con i tuoi appunti originali. Solo come riferimento: puoi eliminarla quando hai finito.`,
          });
      }
    } else if (plan.status === "new" && opts.addStickyNotes) {
      addStickyNote(out, page, "Pagina nuova: non esisteva nella versione precedente.", BLUE);
    } else if (plan.keepOldAsReference && plan.oldIndex !== null) {
      inserts.push({ after: j, old: plan.oldIndex, note: "Versione precedente di questa pagina (riferimento)." });
    }
  }

  // Pagine vecchie eliminate che avevano appunti: in fondo
  const tail: { old: number; note: string }[] = [];
  if (opts.appendRemovedWithNotes) {
    for (const i of p.removed) {
      if ((p.items[i] ?? []).length)
        tail.push({
          old: i,
          note: `Pagina ${i + 1} della versione precedente: non esiste più nella nuova versione. Conservata per i tuoi appunti.`,
        });
    }
  }

  // Inserimento dall'ultima alla prima, così gli indici restano validi
  const toCopy = [...inserts.map((x) => x.old), ...tail.map((x) => x.old)];
  const copied = toCopy.length ? await out.copyPages(old, toCopy) : [];
  for (let k = 0; k < tail.length; k++) {
    const pg = out.addPage(copied[inserts.length + k]);
    if (opts.addStickyNotes) addStickyNote(out, pg, tail[k].note, GREY);
  }
  for (let k = inserts.length - 1; k >= 0; k--) {
    const ins = inserts[k];
    const pg = copied[k];
    if (ins.replace) {
      out.removePage(ins.after);
      out.insertPage(ins.after, pg);
    } else {
      out.insertPage(ins.after + 1, pg);
      if (ins.note) addStickyNote(out, pg, ins.note, GREY);
    }
  }

  out.setProducer("RiPartitura");
  out.setModificationDate(new Date());
  progress?.(1);
  return out.save({ useObjectStreams: true });
}
