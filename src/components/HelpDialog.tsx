import { X, HelpCircle } from "lucide-react";

export function HelpDialog({ onClose }: { onClose: () => void }) {
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal help" onClick={(e) => e.stopPropagation()}>
        <header>
          <h3>
            <HelpCircle size={20} /> Come funziona
          </h3>
          <button className="icon-btn" onClick={onClose}>
            <X size={20} />
          </button>
        </header>
        <div className="help-body">
          <h4>1. Prepara i file</h4>
          <p>
            Ti servono la <b>partitura vecchia con i tuoi appunti</b> e la <b>nuova versione</b> mandata dall'autore.
            Su iPad, se hai scritto con Markup nell'app File o in Libri, il PDF annotato si salva da solo: basta
            sceglierlo qui. Se usi un'app come GoodNotes o Notability, esporta il documento in PDF.
          </p>
          <h4>2. Confronto automatico</h4>
          <p>
            RiPartitura abbina ogni pagina nuova alla vecchia corrispondente, anche se sono state aggiunte o tolte
            delle pagine, e le divide in <span className="badge b-identical">Identiche</span>{" "}
            <span className="badge b-modified">Modificate</span> <span className="badge b-new">Nuove</span>. Sulle
            pagine identiche gli appunti vengono copiati così come sono. Sulle pagine modificate cerca dove si è
            spostata la musica (per esempio se c'è un sistema in più) e sposta gli appunti di conseguenza.
          </p>
          <h4>3. Controlla le pagine modificate</h4>
          <p>
            Apri ogni pagina da controllare. Nella vista <b>Sovrapposta</b> la vecchia versione compare in rosso:
            dove non coincide con il nero, la musica è cambiata. Seleziona gli appunti trascinando un rettangolo e
            spostali dove servono. Gli appunti in <span className="warn-text">giallo</span> sono quelli di cui il
            programma non era sicuro.
          </p>
          <h4>4. Scarica e continua sul tablet</h4>
          <p>
            Il PDF finale contiene la nuova partitura con i tuoi appunti come <b>annotazioni vere</b>: sul tablet le
            puoi spostare, cancellare o correggere come sempre. Le zone cambiate sono evidenziate con riquadri
            arancioni tratteggiati, anche questi cancellabili. Su iPad usa "Condividi / Apri in…" per salvare
            direttamente in File o aprirlo in Libri.
          </p>
          <h4>Gli appunti non risultano?</h4>
          <p>
            Alcune app "stampano" gli appunti sulla pagina quando esportano il PDF, e allora non sono più
            annotazioni separate. In questo caso carica anche la <b>vecchia versione senza appunti</b> (dalle
            opzioni avanzate): confrontandola con la tua copia, RiPartitura ritaglia la tua scrittura e la sposta
            come immagine, che sul tablet puoi spostare o cancellare.
          </p>
          <h4>Privacy</h4>
          <p>I file restano sul tuo dispositivo: l'elaborazione avviene tutta nel browser.</p>
          <p>
            Il lavoro si salva da solo: puoi chiudere la pagina e riprenderlo il giorno dopo dallo stesso browser,
            con il pulsante "Riprendi" nella schermata iniziale. Si conserva un solo lavoro alla volta.
          </p>
        </div>
      </div>
    </div>
  );
}
