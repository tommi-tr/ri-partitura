export type Rect = [number, number, number, number]; // x1, y1, x2, y2 in unità PDF

export type PageStatus = "identical" | "modified" | "new";

/** Un elemento di appunti che può essere trasferito: un'annotazione PDF vera
 *  oppure un "pezzo di inchiostro" estratto da una pagina con appunti stampati. */
export interface NoteItem {
  id: string;
  kind: "annot" | "ink";
  /** Indice della pagina vecchia da cui proviene */
  oldPage: number;
  /** Per kind=annot: posizione dentro l'array /Annots della pagina */
  annotIndex?: number;
  subtype: string;
  rect: Rect;
  /** Per kind=ink: immagine PNG (trasparente) dell'inchiostro estratto */
  png?: Uint8Array;
  /** Gruppo di vicinanza: elementi vicini si spostano insieme nell'allineamento automatico */
  cluster: number;
}

export interface Offset {
  dx: number;
  dy: number;
}

export interface PagePlan {
  newIndex: number;
  /** Pagina vecchia da cui prendere gli appunti (null = nessuna) */
  oldIndex: number | null;
  /** Pagina vecchia abbinata automaticamente */
  autoOldIndex: number | null;
  status: PageStatus;
  similarity: number;
  /** Spostamenti per elemento (in unità PDF della pagina nuova) */
  offsets: Record<string, Offset>;
  /** Elementi che l'utente ha deciso di non trasferire */
  excluded: Record<string, boolean>;
  /** Elementi per cui l'allineamento automatico non è sicuro */
  uncertain: Record<string, boolean>;
  /** Zone cambiate (coordinate della pagina nuova) */
  changes: Rect[];
  /** Tutta la pagina è stata riscritta (differenze troppo estese) */
  rewritten: boolean;
  reviewed: boolean;
  keepOldAsReference: boolean;
  /** Usa direttamente la pagina vecchia (pagina identica con appunti "stampati") */
  useOldPage: boolean;
}

export interface PageMeta {
  index: number;
  /** Riquadro visibile (CropBox) */
  view: Rect;
  rotate: number;
  width: number;
  height: number;
  text: string;
  tokens: string[];
  /** Zone dei numeri di pagina (unità PDF): sempre ignorate nei confronti */
  margins: Rect[];
  /** Zone del testo di intestazione/piè di pagina: ignorate se le due pagine hanno la stessa intestazione */
  bandRects: Rect[];
  /** Firma del testo di intestazione (vedi pageText) */
  bandSig: string;
  /** Miniatura in scala di grigi per il confronto */
  gray: Uint8ClampedArray;
  /** Come gray, ma con intestazioni, piè di pagina e numeri di pagina cancellati (per trovare le pagine identiche) */
  grayF: Uint8ClampedArray;
  grayW: number;
  grayH: number;
}

export interface LoadedFile {
  name: string;
  bytes: Uint8Array;
}

export interface ExportOptions {
  highlightChanges: boolean;
  addStickyNotes: boolean;
  keepOldForModified: boolean;
  appendRemovedWithNotes: boolean;
  fileName: string;
}
