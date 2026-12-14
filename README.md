# RiPartitura

Web app per trasferire gli appunti presi su una partitura PDF (per esempio con la penna sul tablet) nella nuova versione della partitura mandata dall'autore.

## Cosa fa

1. **Carichi** la partitura vecchia con i tuoi appunti e la partitura nuova.
2. **Confronto automatico**: ogni pagina nuova viene abbinata alla vecchia corrispondente, anche se ci sono pagine aggiunte o tolte. Le pagine vengono classificate come *identiche*, *modificate* o *nuove*.
3. **Appunti al posto giusto**: sulle pagine modificate il programma cerca dove si è spostata la musica (un sistema in più, una riga in meno) e sposta gli appunti di conseguenza. Quelli incerti vengono segnalati in giallo.
4. **Editor**: vista sovrapposta (la vecchia versione in rosso), vista affiancata, zone cambiate evidenziate. Selezioni gruppi di appunti trascinando un rettangolo e li sposti con il mouse, il dito o le frecce. Puoi annullare e ripetere.
5. **PDF finale**: la nuova partitura con gli appunti come **annotazioni vere** (Ink, Stamp, ecc.), quindi ancora modificabili sul tablet. In più, a scelta:
   - riquadri arancioni tratteggiati sulle zone cambiate (anche questi cancellabili);
   - una nota adesiva sulle pagine modificate o nuove;
   - la vecchia pagina annotata inserita dopo ogni pagina modificata, come riferimento;
   - le pagine eliminate che avevano appunti, aggiunte in fondo.

### Appunti "stampati"
Alcune app, quando esportano il PDF, fondono gli appunti con la pagina. In questo caso:
- le pagine identiche vengono prese direttamente dalla versione vecchia, così i segni restano;
- caricando anche la **vecchia versione senza appunti** (opzioni avanzate), l'app ritaglia la scrittura confrontando le due copie e la trasferisce come immagine spostabile.

### Privacy
Tutto avviene nel browser: i PDF non vengono mai caricati su un server.

## Sviluppo

```bash
npm install
npm run dev
```

`npm run build` produce la cartella `dist/` (sito statico).

## Pubblicazione su Vercel

Importa il repository su Vercel: il framework (Vite) viene riconosciuto in automatico.
- Build command: `npm run build`
- Output directory: `dist`

## Tecnologie
React + TypeScript + Vite, [pdf.js](https://mozilla.github.io/pdf.js/) per visualizzare e confrontare le pagine, [pdf-lib](https://pdf-lib.js.org/) per copiare le annotazioni e creare il PDF finale.
