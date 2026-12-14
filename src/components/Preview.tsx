import { useEffect, useState } from "react";
import { ArrowLeft, Download } from "lucide-react";
import { closePdf, openPdf, type PDFDocumentProxy } from "../lib/pdfjs";
import { PageThumb } from "./PageThumb";

/** Anteprima del PDF finale, con le annotazioni come appariranno sul tablet. */
export function Preview({ bytes, name, onClose }: { bytes: Uint8Array; name: string; onClose: () => void }) {
  const [doc, setDoc] = useState<PDFDocumentProxy>();
  const [aspect, setAspect] = useState<number[]>([]);
  useEffect(() => {
    let d: PDFDocumentProxy | undefined;
    openPdf(bytes).then(async (x) => {
      d = x;
      const a: number[] = [];
      for (let i = 1; i <= x.numPages; i++) {
        const vp = (await x.getPage(i)).getViewport({ scale: 1 });
        a.push(vp.width / vp.height);
      }
      setAspect(a);
      setDoc(x);
    });
    return () => {
      if (d) closePdf(d);
    };
  }, [bytes]);

  const download = () => {
    const url = URL.createObjectURL(new Blob([bytes.slice()], { type: "application/pdf" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };

  return (
    <div className="preview">
      <header className="ed-head">
        <button className="btn ghost" onClick={onClose}>
          <ArrowLeft size={18} /> Indietro
        </button>
        <strong className="ellipsis">{name}</strong>
        <div className="spacer" />
        <button className="btn primary" onClick={download}>
          <Download size={18} /> Scarica
        </button>
      </header>
      <div className="preview-body">
        {!doc && <div className="muted">Preparo l'anteprima…</div>}
        {doc &&
          Array.from({ length: doc.numPages }, (_, i) => (
            <figure key={i} className="preview-page">
              <PageThumb doc={doc} index={i} width={900} annotations aspect={aspect[i]} />
              <figcaption>{i + 1}</figcaption>
            </figure>
          ))}
      </div>
    </div>
  );
}
