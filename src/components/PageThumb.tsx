import { useEffect, useRef, useState } from "react";
import { getThumb } from "../lib/thumbs";
import type { PDFDocumentProxy } from "../lib/pdfjs";

interface Props {
  doc: PDFDocumentProxy;
  index: number;
  width?: number;
  annotations?: boolean;
  className?: string;
  alt?: string;
  /** larghezza/altezza della pagina, per riservare lo spazio prima del caricamento */
  aspect?: number;
}

/** Miniatura che si genera solo quando entra nello schermo. */
export function PageThumb({ doc, index, width = 260, annotations = false, className, alt, aspect }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [url, setUrl] = useState<string>();
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true);
          io.disconnect();
        }
      },
      { rootMargin: "400px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!visible) return;
    let alive = true;
    setUrl(undefined);
    getThumb(doc, index, width, annotations).then((u) => alive && setUrl(u));
    return () => {
      alive = false;
    };
  }, [visible, doc, index, width, annotations]);

  return (
    <div ref={ref} className={`thumb ${className ?? ""}`} style={aspect ? { aspectRatio: String(aspect) } : undefined}>
      {url ? <img src={url} alt={alt ?? `Pagina ${index + 1}`} draggable={false} /> : <div className="thumb-skeleton" />}
    </div>
  );
}
