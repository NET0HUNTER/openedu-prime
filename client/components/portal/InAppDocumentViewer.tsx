import React, { useEffect, useRef, useState } from 'react';
import { Download, FileText, Printer, X } from 'lucide-react';

export interface ViewerDocument {
  title: string;
  subtitle?: string;
  viewUrl: string;
  downloadUrl?: string;
}

export const InAppDocumentViewer: React.FC<{
  doc: ViewerDocument | null;
  onClose: () => void;
}> = ({ doc, onClose }) => {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    setLoaded(false);
  }, [doc?.viewUrl]);

  useEffect(() => {
    if (!doc) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [doc, onClose]);

  if (!doc) return null;

  const handlePrint = () => {
    try {
      iframeRef.current?.contentWindow?.focus();
      iframeRef.current?.contentWindow?.print();
    } catch {
      window.open(doc.viewUrl, '_blank', 'noopener,noreferrer');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/55 flex items-center justify-center p-3 md:p-6"
      role="dialog"
      aria-modal="true"
      aria-label={doc.title}
      onClick={onClose}
    >
      <div
        className="bg-white border border-[#dee2e6] rounded-[4px] w-full max-w-5xl h-[86vh] flex flex-col overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 bg-[#f8f9fa] border-b border-[#dee2e6] flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-8 h-8 rounded-[4px] bg-[var(--oe-surface-pale-blue)] text-[var(--oe-brand-primary)] flex items-center justify-center shrink-0">
              <FileText size={16} />
            </span>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-slate-900 truncate">{doc.title}</h2>
              {doc.subtitle && <div className="text-[11px] text-slate-500 truncate">{doc.subtitle}</div>}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0 text-xs">
            <button
              type="button"
              onClick={handlePrint}
              className="px-3 py-1.5 rounded-[4px] border border-[#dee2e6] bg-white hover:bg-slate-100 text-slate-800 font-semibold inline-flex items-center gap-1.5"
            >
              <Printer size={13} /> Print
            </button>
            {doc.downloadUrl && (
              <a
                href={doc.downloadUrl}
                download
                className="px-3 py-1.5 rounded-[4px] bg-[var(--oe-brand-primary)] hover:bg-[var(--oe-brand-primary-dark)] text-white font-semibold inline-flex items-center gap-1.5"
              >
                <Download size={13} /> Download PDF
              </a>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close document viewer"
              className="p-1.5 rounded-[4px] border border-[#dee2e6] bg-white hover:bg-slate-100 text-slate-600"
            >
              <X size={15} />
            </button>
          </div>
        </div>

        <div className="relative flex-1 bg-slate-100 overflow-hidden">
          {!loaded && (
            <div className="absolute inset-0 flex items-center justify-center text-xs text-slate-500 bg-slate-50">
              Loading document preview...
            </div>
          )}
          <iframe
            ref={iframeRef}
            src={doc.viewUrl}
            title={doc.title}
            onLoad={() => setLoaded(true)}
            className="w-full h-full border-0 bg-white"
          />
        </div>
      </div>
    </div>
  );
};
