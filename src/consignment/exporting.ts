/** Print and PDF helpers for consignment documents. */
import { cleanOklColorsAndPatchGetComputedStyle } from '../utils/canvasExport';

export const PRINT_BODY_CLASS = 'cn-printing';

async function waitForImages(root: ParentNode) {
  const imgs = Array.from(root.querySelectorAll('img'));
  await Promise.all(imgs.map(img => (img.complete ? Promise.resolve() : new Promise(r => { img.onload = img.onerror = () => r(null); }))));
}

/** Prints whatever is mounted in #cn-print-root (A4 CSS in index.css hides the rest of the app). */
export async function printMountedDocument() {
  const root = document.getElementById('cn-print-root');
  if (!root) return;
  await waitForImages(root);
  document.body.classList.add(PRINT_BODY_CLASS);
  const done = () => { document.body.classList.remove(PRINT_BODY_CLASS); window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done);
  await new Promise(r => requestAnimationFrame(() => r(null)));
  window.print();
}

/** Renders an unscaled A4-width element into a (multi-page) A4 PDF blob. */
export async function elementToPdfBlob(el: HTMLElement): Promise<Blob> {
  await waitForImages(el);
  const [{ default: html2canvas }, { default: jsPDF }] = await Promise.all([import('html2canvas'), import('jspdf')]);
  const canvas = await html2canvas(el, {
    scale: 2.5, useCORS: true, backgroundColor: '#FFFFFF',
    onclone: (d: Document) => cleanOklColorsAndPatchGetComputedStyle(d),
  });
  const pdf = new jsPDF('p', 'mm', 'a4');
  const pageW = pdf.internal.pageSize.getWidth();
  const pageH = pdf.internal.pageSize.getHeight();
  const pxPerMm = canvas.width / pageW;
  const pagePx = Math.floor(pageH * pxPerMm);
  let y = 0;
  let first = true;
  while (y < canvas.height) {
    const h = Math.min(pagePx, canvas.height - y);
    const slice = document.createElement('canvas');
    slice.width = canvas.width; slice.height = h;
    slice.getContext('2d')!.drawImage(canvas, 0, y, canvas.width, h, 0, 0, canvas.width, h);
    if (!first) pdf.addPage();
    pdf.addImage(slice.toDataURL('image/png'), 'PNG', 0, 0, pageW, h / pxPerMm);
    first = false;
    y += h;
  }
  return pdf.output('blob');
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/** Shares the PDF through the phone share sheet when supported; otherwise downloads it. */
export async function shareOrDownloadPdf(blob: Blob, filename: string, text: string): Promise<'shared' | 'downloaded'> {
  const file = new File([blob], filename, { type: 'application/pdf' });
  const nav: any = navigator;
  if (nav.canShare && nav.canShare({ files: [file] })) {
    try { await nav.share({ files: [file], title: filename, text }); return 'shared'; } catch (e: any) { if (e?.name === 'AbortError') return 'shared'; }
  }
  downloadBlob(blob, filename);
  return 'downloaded';
}
