import { useCallback, useEffect, useState } from "react";
import { Download, HelpCircle, RotateCcw } from "lucide-react";
import type { LoadedFile, PagePlan } from "./types";
import { analyze, type Project } from "./lib/analyze";
import { clearSprites } from "./lib/sprites";
import { clearThumbs } from "./lib/thumbs";
import { makeDemo } from "./lib/demo";
import { clearSession, loadSession, saveSession, type SavedSession } from "./lib/session";
import { Upload } from "./components/Upload";
import { Review } from "./components/Review";
import { Editor } from "./components/Editor";
import { ExportDialog } from "./components/ExportDialog";
import { Preview } from "./components/Preview";
import { HelpDialog } from "./components/HelpDialog";

type Step = { kind: "upload" } | { kind: "analyzing"; label: string; fraction: number } | { kind: "review" };

export default function App() {
  const [files, setFiles] = useState<{ old?: LoadedFile; new?: LoadedFile; clean?: LoadedFile }>({});
  const [step, setStep] = useState<Step>({ kind: "upload" });
  const [project, setProject] = useState<Project | null>(null);
  const [plans, setPlans] = useState<PagePlan[]>([]);
  const [editing, setEditing] = useState<number | null>(null);
  const [exporting, setExporting] = useState(false);
  const [preview, setPreview] = useState<{ bytes: Uint8Array; name: string } | null>(null);
  const [help, setHelp] = useState(false);
  const [error, setError] = useState<string>();
  const [saved, setSaved] = useState<SavedSession | null>(null);

  // lavoro salvato in una visita precedente
  useEffect(() => {
    loadSession().then(setSaved);
  }, []);

  const run = useCallback(async (old: LoadedFile, neu: LoadedFile, clean?: LoadedFile, restore?: PagePlan[]) => {
    setError(undefined);
    setStep({ kind: "analyzing", label: "Inizio…", fraction: 0 });
    clearSprites();
    clearThumbs();
    try {
      const p = await analyze(old, neu, clean, (label, fraction) => setStep({ kind: "analyzing", label, fraction }));
      if (restore && restore.length === p.plans.length) p.plans = restore;
      setProject(p);
      setPlans(p.plans);
      setStep({ kind: "review" });
      saveSession({ old, neu, clean, plans: p.plans, savedAt: Date.now() });
    } catch (e) {
      console.error(e);
      const msg = e instanceof Error ? e.message : String(e);
      setError(
        /password/i.test(msg)
          ? "Uno dei PDF è protetto da password. Sbloccalo prima di caricarlo."
          : `Non sono riuscito a leggere i file: ${msg}`,
      );
      setStep({ kind: "upload" });
    }
  }, []);

  const updatePlan = useCallback(
    (plan: PagePlan) => {
      setPlans((ps) => {
        const next = ps.map((p) => (p.newIndex === plan.newIndex ? plan : p));
        if (project) project.plans = next;
        return next;
      });
    },
    [project],
  );

  const demo = async () => {
    const d = await makeDemo();
    const old = { name: "Esempio - versione vecchia con appunti.pdf", bytes: d.old };
    const neu = { name: "Esempio - versione nuova.pdf", bytes: d.neu };
    setFiles({ old, new: neu });
    run(old, neu);
  };

  // salvataggio automatico: a ogni modifica, dopo mezzo secondo di calma
  useEffect(() => {
    if (step.kind !== "review" || !project) return;
    const t = setTimeout(() => {
      saveSession({
        old: project.oldFile,
        neu: project.newFile,
        clean: project.cleanFile,
        plans,
        savedAt: Date.now(),
      });
    }, 500);
    return () => clearTimeout(t);
  }, [plans, project, step.kind]);

  const restart = () => {
    if (step.kind === "review" && !confirm("Ricominciare? Il lavoro salvato su questo confronto verrà cancellato.")) return;
    clearSession();
    setSaved(null);
    setProject(null);
    setPlans([]);
    setEditing(null);
    setStep({ kind: "upload" });
  };

  return (
    <div className="app">
      <header className="topbar">
        <button className="brand" onClick={restart} title="Torna all'inizio">
          <img src={import.meta.env.BASE_URL + "favicon.svg"} alt="" />
          <span>
            Ri<b>Partitura</b>
          </span>
        </button>
        {project && step.kind === "review" && (
          <div className="files-pill hide-sm" title={`${project.oldFile.name} → ${project.newFile.name}`}>
            <span className="ellipsis">{project.oldFile.name}</span>
            <span className="arrow">→</span>
            <span className="ellipsis">{project.newFile.name}</span>
          </div>
        )}
        <div className="spacer" />
        <button className="icon-btn" onClick={() => setHelp(true)} title="Come funziona">
          <HelpCircle size={20} />
        </button>
        {step.kind === "review" && (
          <>
            <button className="btn ghost hide-sm" onClick={restart}>
              <RotateCcw size={17} /> Nuovo confronto
            </button>
            <button className="btn primary" onClick={() => setExporting(true)}>
              <Download size={18} /> Scarica PDF
            </button>
          </>
        )}
      </header>

      <main>
        {step.kind === "upload" && (
          <Upload
            oldFile={files.old}
            newFile={files.new}
            cleanFile={files.clean}
            error={error}
            onChange={(w, f) => setFiles((x) => ({ ...x, [w]: f }))}
            onStart={() => files.old && files.new && run(files.old, files.new, files.clean)}
            onDemo={demo}
            resume={saved ? { oldName: saved.old.name, newName: saved.neu.name, savedAt: saved.savedAt } : undefined}
            onResume={() => {
              if (!saved) return;
              setFiles({ old: saved.old, new: saved.neu, clean: saved.clean });
              run(saved.old, saved.neu, saved.clean, saved.plans);
            }}
            onDiscardSaved={() => {
              clearSession();
              setSaved(null);
            }}
          />
        )}
        {step.kind === "analyzing" && (
          <div className="analyzing">
            <div className="spinner-notes" aria-hidden>
              <span>♪</span>
              <span>♫</span>
              <span>♩</span>
            </div>
            <h2>Sto confrontando le partiture…</h2>
            <p className="muted">{step.label}</p>
            <div className="progress wide">
              <div className="progress-bar" style={{ width: `${Math.round(step.fraction * 100)}%` }} />
            </div>
          </div>
        )}
        {step.kind === "review" && project && (
          <Review
            project={project}
            plans={plans}
            onOpen={setEditing}
            onExport={() => setExporting(true)}
            onAddClean={(f) => {
              setFiles((x) => ({ ...x, clean: f }));
              run(project.oldFile, project.newFile, f);
            }}
          />
        )}
      </main>

      {editing !== null && project && (
        <Editor
          project={project}
          plans={plans}
          index={editing}
          onChangePlan={updatePlan}
          onNavigate={setEditing}
          onClose={() => setEditing(null)}
          onExport={() => {
            setEditing(null);
            setExporting(true);
          }}
        />
      )}
      {exporting && project && (
        <ExportDialog
          project={project}
          onClose={() => setExporting(false)}
          onPreview={(bytes, name) => {
            setExporting(false);
            setPreview({ bytes, name });
          }}
        />
      )}
      {preview && <Preview bytes={preview.bytes} name={preview.name} onClose={() => setPreview(null)} />}
      {help && <HelpDialog onClose={() => setHelp(false)} />}
    </div>
  );
}
