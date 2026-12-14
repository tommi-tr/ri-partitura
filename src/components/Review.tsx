import { useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  CircleDashed,
  Copy,
  FilePlus2,
  Info,
  PenLine,
  Trash2,
  Upload as UploadIcon,
} from "lucide-react";
import type { Project } from "../lib/analyze";
import type { LoadedFile, PagePlan } from "../types";
import { PageThumb } from "./PageThumb";
import { activeItems } from "../lib/export";

type Filter = "todo" | "all" | "modified" | "identical" | "new";

interface Props {
  project: Project;
  plans: PagePlan[];
  onOpen: (newIndex: number) => void;
  onAddClean: (f: LoadedFile) => void;
}

export function statusLabel(p: PagePlan) {
  if (p.status === "identical") return p.useOldPage ? "Identica (pagina vecchia)" : "Identica";
  if (p.status === "modified") return p.rewritten ? "Riscritta" : "Modificata";
  return "Nuova";
}

export function needsReview(p: PagePlan) {
  return p.status !== "identical" && !p.reviewed;
}

export function Review({ project, plans, onOpen, onAddClean }: Props) {
  const stats = useMemo(() => {
    const s = { identical: 0, modified: 0, new: 0, todo: 0, notes: 0, uncertain: 0 };
    for (const p of plans) {
      s[p.status]++;
      if (needsReview(p)) s.todo++;
      s.notes += activeItems(project, p).length;
      s.uncertain += Object.keys(p.uncertain).filter((k) => !p.excluded[k]).length;
    }
    return s;
  }, [plans, project]);
  const [filter, setFilter] = useState<Filter>(stats.todo ? "todo" : "all");

  const shown = plans.filter((p) => {
    if (filter === "all") return true;
    if (filter === "todo") return needsReview(p);
    return p.status === filter;
  });
  const removedWithNotes = project.removed.filter((i) => project.items[i].length);
  const firstTodo = plans.find(needsReview);
  const reviewable = plans.filter((p) => p.status !== "identical");
  const doneFrac = reviewable.length ? reviewable.filter((p) => p.reviewed).length / reviewable.length : 1;
  const totalOldNotes = project.items.reduce((s, l) => s + l.length, 0);

  return (
    <div className="review">
      <section className="summary card">
        <div className="summary-main">
          <h2>
            {stats.todo
              ? `${stats.todo} ${stats.todo === 1 ? "pagina da controllare" : "pagine da controllare"}`
              : "Tutto controllato!"}
          </h2>
          <p className="muted">
            {project.oldDoc.numPages} pagine nella versione vecchia, {project.newDoc.numPages} nella nuova.{" "}
            {totalOldNotes} appunti trovati, {stats.notes} verranno trasferiti.
          </p>
          <div className="progress">
            <div className="progress-bar" style={{ width: `${Math.round(doneFrac * 100)}%` }} />
          </div>
          {firstTodo && (
            <button className="btn primary" onClick={() => onOpen(firstTodo.newIndex)}>
              <PenLine size={18} /> Inizia il controllo <ArrowRight size={16} />
            </button>
          )}
        </div>
        <div className="stat-grid">
          <div className="stat ok">
            <CheckCircle2 size={20} />
            <b>{stats.identical}</b>
            <span>identiche</span>
          </div>
          <div className="stat warn">
            <PenLine size={20} />
            <b>{stats.modified}</b>
            <span>modificate</span>
          </div>
          <div className="stat info">
            <FilePlus2 size={20} />
            <b>{stats.new}</b>
            <span>nuove</span>
          </div>
          <div className="stat gone">
            <Trash2 size={20} />
            <b>{project.removed.length}</b>
            <span>eliminate</span>
          </div>
        </div>
      </section>

      {project.flattenedSuspected && !project.cleanFile && (
        <FlattenedBanner baked={project.bakedPages} onAddClean={onAddClean} />
      )}
      {!project.flattenedSuspected && project.bakedPages > 0 && (
        <div className="banner info">
          <Info size={18} />
          <div>
            In {project.bakedPages} pagine identiche ho trovato segni che non sono annotazioni modificabili: per quelle
            pagine tengo direttamente la pagina vecchia, così non perdi niente.
          </div>
        </div>
      )}
      {stats.uncertain > 0 && (
        <div className="banner warn">
          <AlertTriangle size={18} />
          <div>
            Per {stats.uncertain} appunti non sono riuscito a capire con certezza dove si è spostata la musica: li
            trovi evidenziati in giallo nell'editor. Sono rimasti nella posizione originale.
          </div>
        </div>
      )}

      <div className="filters">
        {(
          [
            ["todo", `Da controllare (${stats.todo})`],
            ["all", `Tutte (${plans.length})`],
            ["modified", `Modificate (${stats.modified})`],
            ["new", `Nuove (${stats.new})`],
            ["identical", `Identiche (${stats.identical})`],
          ] as [Filter, string][]
        ).map(([k, label]) => (
          <button key={k} className={`chip ${filter === k ? "active" : ""}`} onClick={() => setFilter(k)}>
            {label}
          </button>
        ))}
      </div>

      {shown.length === 0 ? (
        <div className="empty card">
          <CheckCircle2 size={36} />
          <p>Nessuna pagina in questo elenco. Puoi scaricare il PDF quando vuoi.</p>
        </div>
      ) : (
        <div className="grid">
          {shown.map((p) => (
            <PageCard key={p.newIndex} project={project} plan={p} onOpen={() => onOpen(p.newIndex)} />
          ))}
        </div>
      )}

      {project.removed.length > 0 && (
        <section className="removed">
          <h3>
            <Trash2 size={18} /> Pagine della versione vecchia che non ci sono più
          </h3>
          <p className="muted">
            {removedWithNotes.length
              ? "Alcune avevano appunti. Puoi assegnarle a una pagina nuova dall'editor (\"Appunti presi da\") oppure aggiungerle in fondo al PDF al momento del download."
              : "Nessuna di queste pagine aveva appunti."}
          </p>
          <div className="removed-row">
            {project.removed.map((i) => (
              <div key={i} className="removed-item">
                <PageThumb
                  doc={project.oldDoc}
                  index={i}
                  width={160}
                  annotations
                  aspect={project.oldMeta[i].width / project.oldMeta[i].height}
                />
                <span>
                  p. {i + 1}
                  {project.items[i].length ? ` · ${project.items[i].length} appunti` : ""}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function FlattenedBanner({ baked, onAddClean }: { baked: number; onAddClean: (f: LoadedFile) => void }) {
  return (
    <div className="banner warn big">
      <AlertTriangle size={22} />
      <div>
        <strong>Non ho trovato appunti modificabili nel PDF vecchio.</strong>
        <p>
          Probabilmente l'app del tablet li ha "stampati" sulla pagina quando hai esportato il file.{" "}
          {baked > 0 && `Per le ${baked} pagine rimaste uguali tengo la pagina vecchia con i tuoi segni. `}
          Per trasferire anche gli appunti delle pagine modificate carica la <b>vecchia versione senza appunti</b> che
          ti aveva mandato l'autore: ritaglierò la tua scrittura confrontando le due copie. In alternativa, al
          download puoi far inserire la vecchia pagina annotata dopo ogni pagina modificata.
        </p>
        <label className="btn small">
          <UploadIcon size={15} /> Carica la versione vecchia senza appunti
          <input
            type="file"
            accept="application/pdf,.pdf"
            hidden
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (f) onAddClean({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) });
            }}
          />
        </label>
      </div>
    </div>
  );
}

function PageCard({ project, plan, onOpen }: { project: Project; plan: PagePlan; onOpen: () => void }) {
  const nm = project.newMeta[plan.newIndex];
  const notes = activeItems(project, plan).length;
  const unc = Object.keys(plan.uncertain).filter((k) => !plan.excluded[k]).length;
  const moved = Object.entries(plan.offsets).filter(
    ([k, o]) => !plan.excluded[k] && (Math.abs(o.dx) > 0.5 || Math.abs(o.dy) > 0.5),
  ).length;
  return (
    <button className={`page-card s-${plan.status} ${needsReview(plan) ? "todo" : ""}`} onClick={onOpen}>
      <div className="pc-thumbs">
        <PageThumb doc={project.newDoc} index={plan.newIndex} width={300} aspect={nm.width / nm.height} />
        {plan.oldIndex !== null && (
          <div className="pc-old" title={`Pagina vecchia ${plan.oldIndex + 1} con i tuoi appunti`}>
            <PageThumb
              doc={project.oldDoc}
              index={plan.oldIndex}
              width={140}
              annotations
              aspect={project.oldMeta[plan.oldIndex].width / project.oldMeta[plan.oldIndex].height}
            />
          </div>
        )}
        <span className={`badge b-${plan.status}`}>{statusLabel(plan)}</span>
        {plan.reviewed && plan.status !== "identical" && (
          <span className="reviewed" title="Controllata">
            <CheckCircle2 size={22} />
          </span>
        )}
      </div>
      <div className="pc-info">
        <div className="pc-title">
          Pagina {plan.newIndex + 1}
          {plan.oldIndex !== null && plan.oldIndex !== plan.newIndex && (
            <span className="muted"> · era la {plan.oldIndex + 1}</span>
          )}
        </div>
        <div className="pc-meta">
          {plan.useOldPage ? (
            <span>
              <Copy size={13} /> pagina vecchia conservata
            </span>
          ) : notes ? (
            <span>
              <PenLine size={13} /> {notes} appunti{moved ? ` · ${moved} spostati` : ""}
            </span>
          ) : (
            <span className="muted">
              <CircleDashed size={13} /> nessun appunto
            </span>
          )}
          {unc > 0 && (
            <span className="warn-text">
              <AlertTriangle size={13} /> {unc} da verificare
            </span>
          )}
        </div>
      </div>
    </button>
  );
}
