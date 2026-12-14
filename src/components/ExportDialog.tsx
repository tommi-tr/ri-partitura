import { useState } from "react";
import { Download, Loader2, Share2, X, FileCheck2, AlertTriangle } from "lucide-react";
import type { ExportOptions } from "../types";
import type { Project } from "../lib/analyze";
import { buildOutput } from "../lib/export";
import { needsReview } from "./Review";

interface Props {
  project: Project;
  onClose: () => void;
  onPreview: (bytes: Uint8Array, name: string) => void;
}

function defaultName(p: Project) {
  const base = p.newFile.name.replace(/\.pdf$/i, "");
  return `${base} - con appunti.pdf`;
}

export function ExportDialog({ project, onClose, onPreview }: Props) {
  const [opts, setOpts] = useState<ExportOptions>({
    highlightChanges: true,
    addStickyNotes: true,
    keepOldForModified: project.flattenedSuspected && !project.cleanFile,
    appendRemovedWithNotes: false,
    fileName: defaultName(project),
  });
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [result, setResult] = useState<Uint8Array>();
  const [error, setError] = useState<string>();
  const todo = project.plans.filter(needsReview).length;
  const removedWithNotes = project.removed.filter((i) => project.items[i].length).length;
  const canShare = typeof navigator !== "undefined" && "canShare" in navigator;

  const set = <K extends keyof ExportOptions>(k: K, v: ExportOptions[K]) => {
    setOpts((o) => ({ ...o, [k]: v }));
    setResult(undefined);
  };

  const fileName = opts.fileName.toLowerCase().endsWith(".pdf") ? opts.fileName : `${opts.fileName}.pdf`;

  const build = async () => {
    setBusy(true);
    setError(undefined);
    try {
      const bytes = await buildOutput(project, opts, setProgress);
      setResult(bytes);
      return bytes;
    } catch (e) {
      console.error(e);
      setError("Non sono riuscito a creare il PDF: " + (e instanceof Error ? e.message : String(e)));
    } finally {
      setBusy(false);
    }
  };

  const download = async () => {
    const bytes = result ?? (await build());
    if (!bytes) return;
    const url = URL.createObjectURL(new Blob([bytes.slice()], { type: "application/pdf" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };

  const share = async () => {
    const bytes = result ?? (await build());
    if (!bytes) return;
    const file = new File([bytes.slice()], fileName, { type: "application/pdf" });
    try {
      if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], title: fileName });
      else await download();
    } catch {
      /* annullato dall'utente */
    }
  };

  const preview = async () => {
    const bytes = result ?? (await build());
    if (bytes) onPreview(bytes, fileName);
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <header>
          <h3>
            <FileCheck2 size={20} /> Scarica la partitura aggiornata
          </h3>
          <button className="icon-btn" onClick={onClose}>
            <X size={20} />
          </button>
        </header>
        {todo > 0 && (
          <div className="banner warn">
            <AlertTriangle size={18} />
            <div>
              {todo === 1 ? "C'è ancora 1 pagina" : `Ci sono ancora ${todo} pagine`} da controllare. Puoi scaricare lo
              stesso e sistemare gli appunti direttamente sul tablet.
            </div>
          </div>
        )}
        <div className="opts">
          <label className="check">
            <input
              type="checkbox"
              checked={opts.highlightChanges}
              onChange={(e) => set("highlightChanges", e.target.checked)}
            />
            <div>
              <b>Evidenzia le zone cambiate</b>
              <span>Riquadri arancioni tratteggiati attorno alle parti modificate. Sono annotazioni: le cancelli con un tocco.</span>
            </div>
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={opts.addStickyNotes}
              onChange={(e) => set("addStickyNotes", e.target.checked)}
            />
            <div>
              <b>Aggiungi una nota sulle pagine modificate e nuove</b>
              <span>Una piccola nota adesiva in alto a destra ti ricorda cosa è cambiato.</span>
            </div>
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={opts.keepOldForModified}
              onChange={(e) => set("keepOldForModified", e.target.checked)}
            />
            <div>
              <b>Inserisci la vecchia pagina annotata dopo ogni pagina modificata</b>
              <span>Utile per ricopiare a mano gli appunti. Le pagine in più si eliminano facilmente quando hai finito.</span>
            </div>
          </label>
          {removedWithNotes > 0 && (
            <label className="check">
              <input
                type="checkbox"
                checked={opts.appendRemovedWithNotes}
                onChange={(e) => set("appendRemovedWithNotes", e.target.checked)}
              />
              <div>
                <b>Aggiungi in fondo le pagine eliminate che avevano appunti ({removedWithNotes})</b>
                <span>Così non perdi nulla di quello che avevi scritto.</span>
              </div>
            </label>
          )}
          <label className="field">
            <span>Nome del file</span>
            <input value={opts.fileName} onChange={(e) => set("fileName", e.target.value)} />
          </label>
        </div>
        {error && <div className="banner error">{error}</div>}
        <footer>
          <button className="btn ghost" onClick={preview} disabled={busy}>
            Anteprima
          </button>
          {canShare && (
            <button className="btn" onClick={share} disabled={busy} title="Apri in File, Libri o un'altra app">
              <Share2 size={18} /> Condividi / Apri in…
            </button>
          )}
          <button className="btn primary" onClick={download} disabled={busy}>
            {busy ? <Loader2 size={18} className="spin" /> : <Download size={18} />}
            {busy ? `Creo il PDF… ${Math.round(progress * 100)}%` : "Scarica PDF"}
          </button>
        </footer>
      </div>
    </div>
  );
}
