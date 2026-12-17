import { useRef, useState, type DragEvent } from "react";
import { ChevronDown, History, FileMusic, FilePlus2, FileX2, Lock, Sparkles, Upload as UploadIcon, Wand2 } from "lucide-react";
import type { LoadedFile } from "../types";

interface Props {
  oldFile?: LoadedFile;
  newFile?: LoadedFile;
  cleanFile?: LoadedFile;
  onChange: (which: "old" | "new" | "clean", f: LoadedFile | undefined) => void;
  onStart: () => void;
  onDemo: () => void;
  resume?: { oldName: string; newName: string; savedAt: number };
  onResume: () => void;
  onDiscardSaved: () => void;
  error?: string;
}

function fmtSize(n: number) {
  return n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.round(n / 1e3)} KB`;
}

async function readFile(f: File): Promise<LoadedFile> {
  return { name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) };
}

function DropZone(props: {
  step: number;
  title: string;
  hint: string;
  icon: React.ReactNode;
  file?: LoadedFile;
  onFile: (f: LoadedFile | undefined) => void;
  accent: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [err, setErr] = useState<string>();

  const take = async (f?: File | null) => {
    if (!f) return;
    if (!/\.pdf$/i.test(f.name) && f.type !== "application/pdf") {
      setErr("Serve un file PDF");
      return;
    }
    setErr(undefined);
    props.onFile(await readFile(f));
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    take(e.dataTransfer.files?.[0]);
  };

  return (
    <div
      className={`dropzone ${over ? "over" : ""} ${props.file ? "filled" : ""}`}
      style={{ ["--accent" as string]: props.accent }}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={onDrop}
      onClick={() => input.current?.click()}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && input.current?.click()}
    >
      <input
        ref={input}
        type="file"
        accept="application/pdf,.pdf"
        hidden
        onChange={(e) => {
          take(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      <div className="dz-step">{props.step}</div>
      <div className="dz-icon">{props.icon}</div>
      <div className="dz-title">{props.title}</div>
      {props.file ? (
        <div className="dz-file" onClick={(e) => e.stopPropagation()}>
          <FileMusic size={18} />
          <span className="dz-name" title={props.file.name}>
            {props.file.name}
          </span>
          <span className="dz-size">{fmtSize(props.file.bytes.length)}</span>
          <button className="icon-btn" title="Rimuovi" onClick={() => props.onFile(undefined)}>
            <FileX2 size={16} />
          </button>
        </div>
      ) : (
        <div className="dz-hint">{props.hint}</div>
      )}
      {err && <div className="dz-err">{err}</div>}
      <div className="dz-cta">
        <UploadIcon size={15} /> {props.file ? "Cambia file" : "Scegli il PDF o trascinalo qui"}
      </div>
    </div>
  );
}

export function Upload({ oldFile, newFile, cleanFile, onChange, onStart, onDemo, resume, onResume, onDiscardSaved, error }: Props) {
  const [advanced, setAdvanced] = useState(!!cleanFile);
  return (
    <div className="upload">
      {resume && (
        <div className="resume-card">
          <History size={22} />
          <div className="resume-text">
            <b>Hai un lavoro da riprendere</b>
            <span className="muted">
              {resume.oldName} → {resume.newName} · salvato il{" "}
              {new Date(resume.savedAt).toLocaleString("it-IT", { dateStyle: "long", timeStyle: "short" })}
            </span>
          </div>
          <button className="btn primary" onClick={onResume}>
            Riprendi
          </button>
          <button className="btn ghost" onClick={onDiscardSaved} title="Cancella il lavoro salvato in questo browser">
            Scarta
          </button>
        </div>
      )}
      <section className="hero">
        <h1>
          I tuoi appunti, <span className="grad">sulla nuova partitura.</span>
        </h1>
        <p className="lead">
          Carica la partitura vecchia con i tuoi appunti e quella nuova dell'autore. RiPartitura trova le pagine
          cambiate, sposta gli appunti nella nuova versione e ti restituisce un PDF in cui restano{" "}
          <strong>modificabili</strong> sul tablet.
        </p>
      </section>

      <div className="dz-row">
        <DropZone
          step={1}
          title="Partitura vecchia con i tuoi appunti"
          hint="Il PDF che hai annotato con la penna sul tablet"
          icon={<FileMusic size={30} />}
          file={oldFile}
          onFile={(f) => onChange("old", f)}
          accent="#7c5cff"
        />
        <div className="dz-arrow" aria-hidden>
          →
        </div>
        <DropZone
          step={2}
          title="Partitura nuova dell'autore"
          hint="La versione aggiornata, senza appunti"
          icon={<FilePlus2 size={30} />}
          file={newFile}
          onFile={(f) => onChange("new", f)}
          accent="#0fb5a6"
        />
      </div>

      <div className={`advanced ${advanced ? "open" : ""}`}>
        <button className="link-btn" onClick={() => setAdvanced(!advanced)}>
          <ChevronDown size={16} className="chev" /> Opzioni avanzate: appunti "stampati" sulla pagina
        </button>
        {advanced && (
          <div className="advanced-body">
            <p>
              Alcune app (per esempio GoodNotes o Notability quando esporti il PDF "appiattito") fondono gli appunti
              con la pagina e non li lasciano modificabili. In questo caso carica anche la{" "}
              <strong>vecchia versione senza appunti</strong>, così come te l'aveva mandata l'autore: confrontandola
              con la tua copia annotata, RiPartitura riesce a ritagliare la tua scrittura e a spostarla.
            </p>
            <DropZone
              step={3}
              title="Vecchia versione senza appunti (facoltativa)"
              hint="Il PDF originale che avevi ricevuto, prima di scriverci sopra"
              icon={<FileMusic size={26} />}
              file={cleanFile}
              onFile={(f) => onChange("clean", f)}
              accent="#f59e0b"
            />
          </div>
        )}
      </div>

      {error && <div className="banner error">{error}</div>}

      <div className="start-row">
        <button className="btn primary big" disabled={!oldFile || !newFile} onClick={onStart}>
          <Wand2 size={20} /> Confronta le versioni
        </button>
        <button className="btn ghost" onClick={onDemo}>
          <Sparkles size={18} /> Prova con un esempio
        </button>
      </div>

      <div className="privacy">
        <Lock size={14} /> I file non lasciano mai il tuo dispositivo: tutto avviene nel browser, niente viene
        caricato su un server.
      </div>

      <div className="privacy save-note">
        <History size={14} /> <span>
          <b>Il lavoro si salva da solo.</b> Puoi chiudere la pagina e tornare il giorno dopo, o anche più tardi,
          dallo <b>stesso browser</b> sullo stesso dispositivo: troverai qui il pulsante "Riprendi". Si conserva{" "}
          <b>un solo lavoro alla volta</b>: iniziandone un altro, quello precedente viene sostituito.
        </span>
      </div>

      <section className="how">
        <div className="how-item">
          <div className="how-n">1</div>
          <div>
            <strong>Confronto automatico</strong>
            <p>Ogni pagina nuova viene abbinata a quella vecchia, anche se sono state aggiunte o tolte pagine.</p>
          </div>
        </div>
        <div className="how-item">
          <div className="how-n">2</div>
          <div>
            <strong>Appunti al posto giusto</strong>
            <p>
              Dove la musica si è spostata (un sistema in più, una riga in meno) gli appunti la seguono. Puoi
              correggerli trascinandoli.
            </p>
          </div>
        </div>
        <div className="how-item">
          <div className="how-n">3</div>
          <div>
            <strong>PDF pronto per il tablet</strong>
            <p>Gli appunti restano annotazioni vere: li puoi spostare, cancellare o modificare come sempre.</p>
          </div>
        </div>
      </section>
    </div>
  );
}
