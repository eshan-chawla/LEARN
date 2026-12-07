'use client';

import { useImperativeHandle, useRef, useState, type Ref } from 'react';
import type { ViewerPaneHandle } from '@/components/viewer/VideoPane';

interface PdfPaneProps {
  /** Signed URL of the PDF. */
  pdfUrl: string;
  title: string;
  /** Page to open at; read once. */
  initialPage: number | null;
  ref?: Ref<ViewerPaneHandle>;
}

/** The pdf.js viewer the app serves from /pdfjs (same origin, so its app object is reachable). */
interface PdfJsApp {
  page: number;
  pagesCount: number;
}

function viewerBaseUrl(pdfUrl: string) {
  const proxyUrl = `/api/proxy-pdf?url=${encodeURIComponent(pdfUrl)}`;
  return `/pdfjs/web/viewer.html?file=${encodeURIComponent(proxyUrl)}`;
}

/** The bundled pdf.js viewer in an iframe, with page jumps for Ask AI citations and split view. */
export function PdfPane({ pdfUrl, title, initialPage, ref }: PdfPaneProps) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [src, setSrc] = useState(() => {
    const base = viewerBaseUrl(pdfUrl);
    return initialPage ? `${base}#page=${initialPage}` : base;
  });

  useImperativeHandle(
    ref,
    () => {
      const getApp = (): PdfJsApp | null => {
        try {
          const app = (iframeRef.current?.contentWindow as (Window & { PDFViewerApplication?: PdfJsApp }) | null)
            ?.PDFViewerApplication;
          return app && app.pagesCount > 0 ? app : null;
        } catch {
          return null;
        }
      };

      return {
        goTo: (page: number) => {
          if (!Number.isFinite(page) || page < 1) return;
          const target = Math.trunc(page);
          const app = getApp();
          if (app) {
            app.page = Math.min(target, app.pagesCount);
            return;
          }
          // Not ready yet: the viewer reads #page when it opens the document.
          setSrc(`${viewerBaseUrl(pdfUrl)}#page=${target}`);
        },
        getPosition: () => getApp()?.page ?? null,
      };
    },
    [pdfUrl]
  );

  return (
    <div className="h-full overflow-hidden rounded-[24px] border border-stone-200/80 bg-white shadow-[0_24px_80px_rgba(28,25,23,0.10)]">
      <iframe ref={iframeRef} src={src} className="h-full w-full border-0" title={title} />
    </div>
  );
}
