/**
 * Printable documents of the consignment section, styled inline only (no Tailwind classes)
 * so the same markup prints with A4 CSS and exports through html2canvas without colour issues.
 */
import React from 'react';
import { barcodeDataUrl } from './barcode.ts';
import {
  DEFAULT_CUSTOMER, formatSar, INVOICE_LABELS, remaining, withdrawalTotals,
  type CnInvoice, type Consignment, type CnTotals, type ProductReportRow, type ProductWithdrawRow,
} from './logic.ts';

export const CN_COLORS = {
  teal: '#1F7A80',
  tealDark: '#165E63',
  lavender: '#EFE8F8',
  ink: '#1E1B2E',
  muted: '#5B5670',
  border: '#D9D2E9',
  purple: '#5B21B6',
};

const A4_WIDTH = 794; // px at 96dpi

/* ------------------------------ Language ------------------------------
 * Data is entered in Arabic. The English print-out only swaps labels and direction, and uses a
 * product's optional nameEn/descEn (falling back to the Arabic text when they are empty).
 */
export type CnLang = 'ar' | 'en';
export type EnNames = Map<string, { nameEn?: string; descEn?: string }>;

const AR = {
  invoiceNo: 'رقم الفاتورة', date: 'التاريخ', customer: 'العميل', type: 'النوع', standaloneType: 'سحب مستقل', consignmentNo: 'رقم التصريف',
  product: 'اسم المنتج', desc: 'الوصف', barcode: 'باركود', price: 'سعر البيع', count: 'العدد', total: 'الإجمالي', sold: 'المباع', returned: 'المرجع',
  grandTotal: 'الإجمالي الكلي', deliveredValue: 'قيمة البضاعة المسلَّمة', soldValue: 'المبلغ المستحق عن المباع', withdrawnValue: 'قيمة البضاعة المسحوبة', returnedValue: 'قيمة البضاعة المرتجعة',
  pieces: (n: number) => `عدد القطع في هذه الفاتورة: ${n}`, remainingNow: 'المتبقي لدى العميل حالياً', piecesUnit: (n: number) => `${n} قطعة`,
  standaloneNote: 'سحب / مرتجع مستقل: بضاعة استُرجعت من العميل وغير مرتبطة بفاتورة تسليم. العدد = المرجع = الكمية المسحوبة، والإجمالي = سعر البيع × العدد.',
  movementNote: (sold: boolean) => `الإجمالي = سعر البيع × ${sold ? 'المباع' : 'المرجع'} في هذه الفاتورة. العدد = الكمية المسلَّمة في التصريف.`,
  notes: 'ملاحظات', signDeliverer: 'توقيع المسلِّم: ....................', signReceiver: 'توقيع المستلِم: ....................',
  byConsignment: 'حسب التصريف', consignment: 'التصريف', byProduct: 'حسب المنتج', productShort: 'المنتج',
  totalsHead: ['المسلَّم', 'قيمة المسلَّم', 'المباع', 'قيمة المباع', 'المرجع', 'قيمة المرجع', 'المتبقي', 'قيمة المتبقي'],
  wTitle: 'السحب / المرتجع المستقل (غير مرتبط بتصريف)', wNo: 'رقم السحب', wQty: 'المسحوب', wValue: 'قيمة المسحوب', wTotal: 'إجمالي السحب المستقل', docs: 'عدد المستندات',
  brand: 'حياة', store: 'حياة ديزاين',
};
const EN: typeof AR = {
  invoiceNo: 'Invoice No.', date: 'Date', customer: 'Customer', type: 'Type', standaloneType: 'Standalone withdrawal', consignmentNo: 'Consignment No.',
  product: 'Product', desc: 'Description', barcode: 'Barcode', price: 'Price', count: 'Qty', total: 'Total', sold: 'Sold', returned: 'Returned',
  grandTotal: 'Grand total', deliveredValue: 'Value of goods delivered', soldValue: 'Amount due for sold items', withdrawnValue: 'Value of goods withdrawn', returnedValue: 'Value of goods returned',
  pieces: (n: number) => `Pieces in this invoice: ${n}`, remainingNow: 'Currently remaining with the customer', piecesUnit: (n: number) => `${n} pcs`,
  standaloneNote: 'Standalone withdrawal / return: goods taken back from the customer, not linked to a delivery invoice. Qty = Returned = quantity withdrawn; Total = Price × Qty.',
  movementNote: (sold: boolean) => `Total = Price × ${sold ? 'Sold' : 'Returned'} in this invoice. Qty = quantity delivered in the consignment.`,
  notes: 'Notes', signDeliverer: 'Delivered by: ....................', signReceiver: 'Received by: ....................',
  byConsignment: 'By consignment', consignment: 'Consignment', byProduct: 'By product', productShort: 'Product',
  totalsHead: ['Delivered', 'Delivered value', 'Sold', 'Sold value', 'Returned', 'Returned value', 'Remaining', 'Remaining value'],
  wTitle: 'Standalone withdrawals / returns (not linked to a consignment)', wNo: 'Withdrawal No.', wQty: 'Withdrawn', wValue: 'Withdrawn value', wTotal: 'Total standalone withdrawals', docs: 'Documents',
  brand: 'Hayat', store: 'Hayat Design',
};
export const CN_TEXT = { ar: AR, en: EN };

export const INVOICE_LABELS_EN: Record<CnInvoice['type'], string> = {
  delivery: 'Delivery Invoice (Consignment)', sold: 'Sales Invoice', return: 'Return Invoice', withdraw: 'Standalone Withdrawal / Return',
};
export const invoiceLabel = (t: CnInvoice['type'], lang: CnLang = 'ar') => (lang === 'en' ? INVOICE_LABELS_EN[t] : INVOICE_LABELS[t]);

/** Money in the document language: «1,868.00 ر.س» or «SAR 1,868.00». */
export function formatMoney(n: number, lang: CnLang = 'ar'): string {
  if (lang === 'ar') return formatSar(n);
  return `SAR ${(Number.isFinite(n) ? n : 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

const KNOWN_EN: Record<string, string> = { [DEFAULT_CUSTOMER]: 'Al Hayat Library', 'حياة ديزاين': 'Hayat Design' };
export const customerLabel = (name: string, lang: CnLang = 'ar') => (lang === 'en' ? KNOWN_EN[name.trim()] || name : name);

/** English name/description of a line or product, falling back to the Arabic text. */
export function lineText(l: { productId?: string; name: string; description?: string; nameEn?: string; descEn?: string }, lang: CnLang, names?: EnNames) {
  if (lang === 'ar') return { name: l.name, description: l.description || '' };
  const p = l.productId ? names?.get(l.productId) : undefined;
  return { name: l.nameEn || p?.nameEn || l.name, description: l.descEn || p?.descEn || l.description || '' };
}

export function BrandMark({ size = 42, lang = 'ar' }: { size?: number; lang?: CnLang }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2 }}>
      <svg viewBox="0 0 100 100" width={size} height={size} aria-hidden="true">
        <circle cx="50" cy="50" r="48" fill="#F5F3FF" stroke="#E0E7FF" strokeWidth="2" />
        <rect x="35" y="30" width="8" height="40" rx="4" fill="#5B21B6" />
        <rect x="57" y="30" width="8" height="40" rx="4" fill="#5B21B6" />
        <rect x="35" y="46" width="30" height="8" rx="4" fill="#059669" />
        <circle cx="50" cy="80" r="4" fill="#10B981" />
      </svg>
      <div style={{ fontWeight: 800, fontSize: size * 0.48, color: CN_COLORS.purple, lineHeight: 1 }}>{CN_TEXT[lang].brand}</div>
    </div>
  );
}

/** Barcode as an <img> (SVG data URL): EAN-13, or CODE128 for imported codes that fail the EAN-13 check. 140px ≈ 37mm at print scale. */
export function BarcodeImage({ code, width = 140, showText = true, style }: { code: string; width?: number; showText?: boolean; style?: React.CSSProperties }) {
  let src = '';
  try { src = barcodeDataUrl(code, { moduleWidth: 2, height: 50, showText }); } catch { return <span style={{ fontFamily: 'monospace' }}>{code}</span>; }
  const ratio = (showText ? 68 : 50) / 226;
  return <img loading="eager" src={src} alt={code} data-barcode={code} width={width} height={Math.round(width * ratio)} style={{ display: 'block', margin: '0 auto', direction: 'ltr', maxWidth: '100%', height: 'auto', ...style }} />;
}

const cell: React.CSSProperties = { padding: '7px 8px', borderBottom: `1px solid ${CN_COLORS.border}`, textAlign: 'center', verticalAlign: 'middle', fontSize: 12.5 };
const headCell: React.CSSProperties = { ...cell, background: CN_COLORS.teal, color: '#fff', fontWeight: 700, borderBottom: 'none', fontSize: 13 };

function Shell({ children, testId, lang = 'ar' }: { children: React.ReactNode; testId?: string; lang?: CnLang }) {
  return (
    <div data-testid={testId} data-lang={lang} dir={lang === 'en' ? 'ltr' : 'rtl'} lang={lang} style={{ width: A4_WIDTH, boxSizing: 'border-box', padding: '28px 32px', background: '#fff', color: CN_COLORS.ink, fontFamily: "'Cairo', system-ui, sans-serif", letterSpacing: 'normal' }}>
      {children}
    </div>
  );
}

function MetaBox({ label, value, mono, lang = 'ar' }: { label: string; value: string; mono?: boolean; lang?: CnLang }) {
  return (
    <div style={{ border: `1px solid ${CN_COLORS.border}`, borderRadius: 10, padding: '6px 10px', minWidth: 0 }}>
      <div style={{ fontSize: 11, color: CN_COLORS.muted, fontWeight: 700 }}>{label}</div>
      <div style={{ fontSize: 13.5, fontWeight: 800, direction: mono || lang === 'en' ? 'ltr' : 'rtl', textAlign: lang === 'en' ? 'left' : 'right', fontFamily: mono ? 'monospace' : undefined }}>{value}</div>
    </div>
  );
}

export function InvoiceDocument({ invoice, storeName = 'حياة ديزاين', consignment, lang = 'ar', names }: { invoice: CnInvoice; storeName?: string; consignment?: Consignment; lang?: CnLang; names?: EnNames }) {
  const t = invoice.type;
  const T = CN_TEXT[lang];
  const money = (n: number) => formatMoney(n, lang);
  const th: React.CSSProperties = lang === 'en' ? { ...headCell, fontSize: 12, padding: '7px 4px' } : headCell;
  const standalone = t === 'withdraw'; // سحب مستقل: no consignment, العدد and المرجع are the withdrawn quantity
  const qtyCol: 'count' | 'sold' | 'returned' = t === 'delivery' ? 'count' : t === 'sold' ? 'sold' : 'returned';
  const hl = (col: typeof qtyCol): React.CSSProperties => (col === qtyCol && t !== 'delivery' ? { fontWeight: 800, background: 'rgba(31,122,128,0.12)' } : {});
  const sum = (f: (l: CnInvoice['lines'][number]) => number) => invoice.lines.reduce((s, l) => s + f(l), 0);
  const countOf = (l: CnInvoice['lines'][number]) => (t === 'delivery' || standalone ? l.qty : l.delivered);
  const soldOf = (l: CnInvoice['lines'][number]) => (t === 'delivery' || standalone ? null : t === 'sold' ? l.qty : l.sold);
  const retOf = (l: CnInvoice['lines'][number]) => (t === 'delivery' ? null : t === 'return' || standalone ? l.qty : l.returned);
  const remainingAfter = consignment ? consignment.lines.reduce((s, l) => s + remaining(l), 0) : null;
  const totalLabel = t === 'delivery' ? T.deliveredValue : t === 'sold' ? T.soldValue : standalone ? T.withdrawnValue : T.returnedValue;

  return (
    <Shell testId={`cn-invoice-${t}`} lang={lang}>
      <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 6 }}><BrandMark lang={lang} /></div>
      <div style={{ textAlign: 'center', fontSize: 11.5, color: CN_COLORS.muted, fontWeight: 700, marginBottom: 12 }}>{customerLabel(storeName, lang)}</div>
      <div style={{ textAlign: 'center', fontSize: 21, fontWeight: 800, color: CN_COLORS.tealDark, marginBottom: 12 }} data-testid="cn-doc-title">{invoiceLabel(t, lang)}</div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 8, marginBottom: 14 }}>
        <MetaBox lang={lang} label={T.invoiceNo} value={invoice.number} mono />
        <MetaBox lang={lang} label={T.date} value={invoice.date} mono />
        <MetaBox lang={lang} label={T.customer} value={customerLabel(invoice.customerName, lang)} />
        {standalone ? <MetaBox lang={lang} label={T.type} value={T.standaloneType} /> : <MetaBox lang={lang} label={T.consignmentNo} value={invoice.consignmentNumber} mono />}
      </div>
      <table style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed' }}>
        <colgroup>
          {(lang === 'en' ? [16, 15, 20, 11, 7, 12, 8, 11] : [17, 15, 20, 11, 8, 13, 8, 8]).map((w, i) => <col key={i} style={{ width: `${w}%` }} />)}
        </colgroup>
        <thead>
          <tr style={lang === 'en' ? { fontSize: 12 } : undefined}>
            <th style={th}>{T.product}</th>
            <th style={th}>{T.desc}</th>
            <th style={th}>{T.barcode}</th>
            <th style={th}>{T.price}</th>
            <th style={th}>{T.count}</th>
            <th style={th}>{T.total}</th>
            <th style={th}>{T.sold}</th>
            <th style={th}>{T.returned}</th>
          </tr>
        </thead>
        <tbody>
          {invoice.lines.map((l, i) => { const tx = lineText(l, lang, names); return (
            <tr key={l.productId} style={{ background: i % 2 ? CN_COLORS.lavender : '#fff', breakInside: 'avoid' }}>
              <td style={{ ...cell, fontWeight: 700 }}>{tx.name}</td>
              <td style={{ ...cell, color: CN_COLORS.muted, fontSize: 11.5 }}>{tx.description || '—'}</td>
              <td style={{ ...cell, padding: '4px 2px' }}><BarcodeImage code={l.barcode} width={140} /></td>
              <td style={{ ...cell, whiteSpace: 'nowrap' }}>{money(l.price)}</td>
              <td style={{ ...cell, ...hl('count') }}>{countOf(l)}</td>
              <td style={{ ...cell, whiteSpace: 'nowrap', fontWeight: 700 }}>{money(l.qty * l.price)}</td>
              <td style={{ ...cell, ...hl('sold') }}>{soldOf(l) ?? ''}</td>
              <td style={{ ...cell, ...hl('returned') }}>{retOf(l) ?? ''}</td>
            </tr>
          ); })}
          <tr style={{ background: CN_COLORS.teal, color: '#fff', fontWeight: 800 }}>
            <td style={{ ...cell, color: '#fff', borderBottom: 'none', fontWeight: 800 }} colSpan={4}>{T.grandTotal}</td>
            <td style={{ ...cell, color: '#fff', borderBottom: 'none' }} data-testid="cn-total-count">{sum(countOf)}</td>
            <td style={{ ...cell, color: '#fff', borderBottom: 'none', whiteSpace: 'nowrap' }} data-testid="cn-total-amount">{money(invoice.totalAmount)}</td>
            <td style={{ ...cell, color: '#fff', borderBottom: 'none' }}>{t === 'delivery' || standalone ? '' : sum(l => soldOf(l) || 0)}</td>
            <td style={{ ...cell, color: '#fff', borderBottom: 'none' }}>{t === 'delivery' ? '' : sum(l => retOf(l) || 0)}</td>
          </tr>
        </tbody>
      </table>
      <div style={{ display: 'flex', gap: 10, marginTop: 14, flexWrap: 'wrap' }}>
        <div style={{ flex: '1 1 220px', border: `2px solid ${CN_COLORS.teal}`, borderRadius: 10, padding: '8px 12px' }}>
          <div style={{ fontSize: 11.5, color: CN_COLORS.muted, fontWeight: 700 }}>{totalLabel}</div>
          <div style={{ fontSize: 18, fontWeight: 800, color: CN_COLORS.tealDark }}>{money(invoice.totalAmount)}</div>
          <div style={{ fontSize: 11.5, color: CN_COLORS.muted }}>{T.pieces(invoice.totalQty)}</div>
        </div>
        {remainingAfter !== null && t !== 'delivery' && (
          <div style={{ flex: '1 1 220px', border: `1px solid ${CN_COLORS.border}`, borderRadius: 10, padding: '8px 12px' }}>
            <div style={{ fontSize: 11.5, color: CN_COLORS.muted, fontWeight: 700 }}>{T.remainingNow}</div>
            <div style={{ fontSize: 16, fontWeight: 800 }}>{T.piecesUnit(remainingAfter)}</div>
          </div>
        )}
      </div>
      {standalone && (
        <div style={{ fontSize: 11, color: CN_COLORS.muted, marginTop: 8 }}>
          {T.standaloneNote}
        </div>
      )}
      {t !== 'delivery' && !standalone && (
        <div style={{ fontSize: 11, color: CN_COLORS.muted, marginTop: 8 }}>
          {T.movementNote(t === 'sold')}
        </div>
      )}
      {invoice.notes ? <div style={{ fontSize: 12, marginTop: 10, padding: '8px 10px', background: '#FAF8FD', borderRadius: 8 }}>{T.notes}: {invoice.notes}</div> : null}
      <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 28, fontSize: 12, color: CN_COLORS.muted, fontWeight: 700 }}>
        <div>{T.signDeliverer}</div>
        <div>{T.signReceiver}</div>
      </div>
    </Shell>
  );
}

const fmtTotalsCells = (t: CnTotals, lang: CnLang = 'ar') => [
  `${t.delivered.qty}`, formatMoney(t.delivered.amount, lang), `${t.sold.qty}`, formatMoney(t.sold.amount, lang),
  `${t.returned.qty}`, formatMoney(t.returned.amount, lang), `${t.remaining.qty}`, formatMoney(t.remaining.amount, lang),
];

export function ReportDocument({ title, rowsByConsignment, rowsByProduct, totals, filterLabel, withdrawals = [], withdrawByProduct = [], lang = 'ar', names }: {
  title: string; filterLabel: string; totals: CnTotals;
  rowsByConsignment: { c: Consignment; t: CnTotals }[]; rowsByProduct: ProductReportRow[];
  withdrawals?: CnInvoice[]; withdrawByProduct?: ProductWithdrawRow[];
  lang?: CnLang; names?: EnNames;
}) {
  const T = CN_TEXT[lang];
  const totalsHead = T.totalsHead;
  const money = (n: number) => formatMoney(n, lang);
  const pname = (r: { productId: string; name: string }) => lineText(r, lang, names).name;
  const wt = withdrawalTotals(withdrawals);
  const small = { ...cell, fontSize: 11, padding: '5px 4px' };
  const head = { ...headCell, fontSize: 11, padding: '6px 4px' };
  return (
    <Shell testId="cn-report-doc" lang={lang}>
      <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 6 }}><BrandMark size={36} lang={lang} /></div>
      <div style={{ textAlign: 'center', fontSize: 19, fontWeight: 800, color: CN_COLORS.tealDark }}>{title}</div>
      <div style={{ textAlign: 'center', fontSize: 11.5, color: CN_COLORS.muted, marginBottom: 12 }}>{filterLabel}</div>
      <div style={{ fontWeight: 800, margin: '8px 0 6px' }}>{T.byConsignment}</div>
      <table style={{ width: '100%', borderCollapse: 'collapse' }}>
        <thead><tr><th style={head}>{T.consignment}</th><th style={head}>{T.customer}</th><th style={head}>{T.date}</th>{totalsHead.map(h => <th key={h} style={head}>{h}</th>)}</tr></thead>
        <tbody>
          {rowsByConsignment.map(({ c, t }, i) => (
            <tr key={c.id} style={{ background: i % 2 ? CN_COLORS.lavender : '#fff' }}>
              <td style={{ ...small, direction: 'ltr' }}>{c.number}</td><td style={small}>{customerLabel(c.customerName, lang)}</td><td style={small}>{c.date}</td>
              {fmtTotalsCells(t, lang).map((v, k) => <td key={k} style={{ ...small, whiteSpace: 'nowrap' }}>{v}</td>)}
            </tr>
          ))}
          <tr style={{ background: CN_COLORS.teal }}>
            <td style={{ ...small, color: '#fff', fontWeight: 800 }} colSpan={3}>{T.grandTotal}</td>
            {fmtTotalsCells(totals, lang).map((v, k) => <td key={k} style={{ ...small, color: '#fff', fontWeight: 800, whiteSpace: 'nowrap' }}>{v}</td>)}
          </tr>
        </tbody>
      </table>
      <div style={{ fontWeight: 800, margin: '16px 0 6px' }}>{T.byProduct}</div>
      <table style={{ width: '100%', borderCollapse: 'collapse' }}>
        <thead><tr><th style={head}>{T.productShort}</th><th style={head}>{T.barcode}</th>{totalsHead.map(h => <th key={h} style={head}>{h}</th>)}</tr></thead>
        <tbody>
          {rowsByProduct.map((r, i) => (
            <tr key={r.productId} style={{ background: i % 2 ? CN_COLORS.lavender : '#fff' }}>
              <td style={{ ...small, fontWeight: 700 }}>{pname(r)}</td><td style={{ ...small, fontFamily: 'monospace', direction: 'ltr' }}>{r.barcode}</td>
              {fmtTotalsCells(r, lang).map((v, k) => <td key={k} style={{ ...small, whiteSpace: 'nowrap' }}>{v}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
      {withdrawals.length > 0 && (
        <>
          <div style={{ fontWeight: 800, margin: '16px 0 6px' }}>{T.wTitle}</div>
          <table style={{ width: '100%', borderCollapse: 'collapse' }} data-testid="cn-report-doc-withdrawals">
            <thead><tr><th style={head}>{T.wNo}</th><th style={head}>{T.customer}</th><th style={head}>{T.date}</th><th style={head}>{T.wQty}</th><th style={head}>{T.wValue}</th></tr></thead>
            <tbody>
              {withdrawals.map((w, i) => (
                <tr key={w.id} style={{ background: i % 2 ? CN_COLORS.lavender : '#fff' }}>
                  <td style={{ ...small, direction: 'ltr' }}>{w.number}</td><td style={small}>{customerLabel(w.customerName, lang)}</td><td style={small}>{w.date}</td>
                  <td style={small}>{w.totalQty}</td><td style={{ ...small, whiteSpace: 'nowrap' }}>{money(w.totalAmount)}</td>
                </tr>
              ))}
              <tr style={{ background: CN_COLORS.teal }}>
                <td style={{ ...small, color: '#fff', fontWeight: 800 }} colSpan={3}>{T.wTotal}</td>
                <td style={{ ...small, color: '#fff', fontWeight: 800 }}>{wt.qty}</td><td style={{ ...small, color: '#fff', fontWeight: 800, whiteSpace: 'nowrap' }}>{money(wt.amount)}</td>
              </tr>
            </tbody>
          </table>
          <table style={{ width: '100%', borderCollapse: 'collapse', marginTop: 8 }}>
            <thead><tr><th style={head}>{T.productShort}</th><th style={head}>{T.barcode}</th><th style={head}>{T.docs}</th><th style={head}>{T.wQty}</th><th style={head}>{T.wValue}</th></tr></thead>
            <tbody>
              {withdrawByProduct.map((r, i) => (
                <tr key={r.productId} style={{ background: i % 2 ? CN_COLORS.lavender : '#fff' }}>
                  <td style={{ ...small, fontWeight: 700 }}>{pname(r)}</td><td style={{ ...small, fontFamily: 'monospace', direction: 'ltr' }}>{r.barcode}</td>
                  <td style={small}>{r.documents}</td><td style={small}>{r.qty}</td><td style={{ ...small, whiteSpace: 'nowrap' }}>{money(r.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </Shell>
  );
}

export function LabelsDocument({ products, lang = 'ar' }: { products: { id?: string; barcode: string; name: string; nameEn?: string; price: number }[]; lang?: CnLang }) {
  return (
    <Shell testId="cn-labels-doc" lang={lang}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 10 }}>
        {products.map(p => (
          <div key={p.barcode} style={{ border: `1px dashed ${CN_COLORS.border}`, borderRadius: 8, padding: '8px 6px', textAlign: 'center', breakInside: 'avoid' }}>
            <div style={{ fontWeight: 800, fontSize: 13, marginBottom: 2 }}>{lang === 'en' ? p.nameEn || p.name : p.name}</div>
            <BarcodeImage code={p.barcode} width={170} />
            <div style={{ fontWeight: 800, fontSize: 13, color: CN_COLORS.tealDark, marginTop: 2 }}>{formatMoney(p.price, lang)}</div>
          </div>
        ))}
      </div>
    </Shell>
  );
}
