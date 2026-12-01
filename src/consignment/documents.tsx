/**
 * Printable documents of the consignment section, styled inline only (no Tailwind classes)
 * so the same markup prints with A4 CSS and exports through html2canvas without colour issues.
 */
import React from 'react';
import { ean13DataUrl } from './barcode.ts';
import {
  formatSar, INVOICE_LABELS, remaining, withdrawalTotals,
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

export function BrandMark({ size = 42 }: { size?: number }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2 }}>
      <svg viewBox="0 0 100 100" width={size} height={size} aria-hidden="true">
        <circle cx="50" cy="50" r="48" fill="#F5F3FF" stroke="#E0E7FF" strokeWidth="2" />
        <rect x="35" y="30" width="8" height="40" rx="4" fill="#5B21B6" />
        <rect x="57" y="30" width="8" height="40" rx="4" fill="#5B21B6" />
        <rect x="35" y="46" width="30" height="8" rx="4" fill="#059669" />
        <circle cx="50" cy="80" r="4" fill="#10B981" />
      </svg>
      <div style={{ fontWeight: 800, fontSize: size * 0.48, color: CN_COLORS.purple, lineHeight: 1 }}>حياة</div>
    </div>
  );
}

/** EAN-13 as an <img> (SVG data URL). 140px wide is about 37mm at print scale, the nominal EAN-13 size. */
export function BarcodeImage({ code, width = 140, showText = true, style }: { code: string; width?: number; showText?: boolean; style?: React.CSSProperties }) {
  let src = '';
  try { src = ean13DataUrl(code, { moduleWidth: 2, height: 50, showText }); } catch { return <span style={{ fontFamily: 'monospace' }}>{code}</span>; }
  const ratio = (showText ? 68 : 50) / 226;
  return <img src={src} alt={code} data-barcode={code} width={width} height={Math.round(width * ratio)} style={{ display: 'block', margin: '0 auto', direction: 'ltr', maxWidth: '100%', height: 'auto', ...style }} />;
}

const cell: React.CSSProperties = { padding: '7px 8px', borderBottom: `1px solid ${CN_COLORS.border}`, textAlign: 'center', verticalAlign: 'middle', fontSize: 12.5 };
const headCell: React.CSSProperties = { ...cell, background: CN_COLORS.teal, color: '#fff', fontWeight: 700, borderBottom: 'none', fontSize: 13 };

function Shell({ children, testId }: { children: React.ReactNode; testId?: string }) {
  return (
    <div data-testid={testId} dir="rtl" style={{ width: A4_WIDTH, boxSizing: 'border-box', padding: '28px 32px', background: '#fff', color: CN_COLORS.ink, fontFamily: "'Cairo', system-ui, sans-serif", letterSpacing: 'normal' }}>
      {children}
    </div>
  );
}

function MetaBox({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div style={{ border: `1px solid ${CN_COLORS.border}`, borderRadius: 10, padding: '6px 10px', minWidth: 0 }}>
      <div style={{ fontSize: 11, color: CN_COLORS.muted, fontWeight: 700 }}>{label}</div>
      <div style={{ fontSize: 13.5, fontWeight: 800, direction: mono ? 'ltr' : 'rtl', textAlign: 'right', fontFamily: mono ? 'monospace' : undefined }}>{value}</div>
    </div>
  );
}

export function InvoiceDocument({ invoice, storeName = 'حياة ديزاين', consignment }: { invoice: CnInvoice; storeName?: string; consignment?: Consignment }) {
  const t = invoice.type;
  const standalone = t === 'withdraw'; // سحب مستقل: no consignment, العدد and المرجع are the withdrawn quantity
  const qtyCol: 'count' | 'sold' | 'returned' = t === 'delivery' ? 'count' : t === 'sold' ? 'sold' : 'returned';
  const hl = (col: typeof qtyCol): React.CSSProperties => (col === qtyCol && t !== 'delivery' ? { fontWeight: 800, background: 'rgba(31,122,128,0.12)' } : {});
  const sum = (f: (l: CnInvoice['lines'][number]) => number) => invoice.lines.reduce((s, l) => s + f(l), 0);
  const countOf = (l: CnInvoice['lines'][number]) => (t === 'delivery' || standalone ? l.qty : l.delivered);
  const soldOf = (l: CnInvoice['lines'][number]) => (t === 'delivery' || standalone ? null : t === 'sold' ? l.qty : l.sold);
  const retOf = (l: CnInvoice['lines'][number]) => (t === 'delivery' ? null : t === 'return' || standalone ? l.qty : l.returned);
  const remainingAfter = consignment ? consignment.lines.reduce((s, l) => s + remaining(l), 0) : null;
  const totalLabel = t === 'delivery' ? 'قيمة البضاعة المسلَّمة' : t === 'sold' ? 'المبلغ المستحق عن المباع' : standalone ? 'قيمة البضاعة المسحوبة' : 'قيمة البضاعة المرتجعة';

  return (
    <Shell testId={`cn-invoice-${t}`}>
      <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 6 }}><BrandMark /></div>
      <div style={{ textAlign: 'center', fontSize: 11.5, color: CN_COLORS.muted, fontWeight: 700, marginBottom: 12 }}>{storeName}</div>
      <div style={{ textAlign: 'center', fontSize: 21, fontWeight: 800, color: CN_COLORS.tealDark, marginBottom: 12 }}>{INVOICE_LABELS[t]}</div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 8, marginBottom: 14 }}>
        <MetaBox label="رقم الفاتورة" value={invoice.number} mono />
        <MetaBox label="التاريخ" value={invoice.date} mono />
        <MetaBox label="العميل" value={invoice.customerName} />
        {standalone ? <MetaBox label="النوع" value="سحب مستقل" /> : <MetaBox label="رقم التصريف" value={invoice.consignmentNumber} mono />}
      </div>
      <table style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed' }}>
        <colgroup>
          <col style={{ width: '17%' }} /><col style={{ width: '15%' }} /><col style={{ width: '20%' }} /><col style={{ width: '11%' }} />
          <col style={{ width: '8%' }} /><col style={{ width: '13%' }} /><col style={{ width: '8%' }} /><col style={{ width: '8%' }} />
        </colgroup>
        <thead>
          <tr>
            <th style={headCell}>اسم المنتج</th>
            <th style={headCell}>الوصف</th>
            <th style={headCell}>باركود</th>
            <th style={headCell}>سعر البيع</th>
            <th style={headCell}>العدد</th>
            <th style={headCell}>الإجمالي</th>
            <th style={headCell}>المباع</th>
            <th style={headCell}>المرجع</th>
          </tr>
        </thead>
        <tbody>
          {invoice.lines.map((l, i) => (
            <tr key={l.productId} style={{ background: i % 2 ? CN_COLORS.lavender : '#fff', breakInside: 'avoid' }}>
              <td style={{ ...cell, fontWeight: 700 }}>{l.name}</td>
              <td style={{ ...cell, color: CN_COLORS.muted, fontSize: 11.5 }}>{l.description || '—'}</td>
              <td style={{ ...cell, padding: '4px 2px' }}><BarcodeImage code={l.barcode} width={140} /></td>
              <td style={{ ...cell, whiteSpace: 'nowrap' }}>{formatSar(l.price)}</td>
              <td style={{ ...cell, ...hl('count') }}>{countOf(l)}</td>
              <td style={{ ...cell, whiteSpace: 'nowrap', fontWeight: 700 }}>{formatSar(l.qty * l.price)}</td>
              <td style={{ ...cell, ...hl('sold') }}>{soldOf(l) ?? ''}</td>
              <td style={{ ...cell, ...hl('returned') }}>{retOf(l) ?? ''}</td>
            </tr>
          ))}
          <tr style={{ background: CN_COLORS.teal, color: '#fff', fontWeight: 800 }}>
            <td style={{ ...cell, color: '#fff', borderBottom: 'none', fontWeight: 800 }} colSpan={4}>الإجمالي الكلي</td>
            <td style={{ ...cell, color: '#fff', borderBottom: 'none' }} data-testid="cn-total-count">{sum(countOf)}</td>
            <td style={{ ...cell, color: '#fff', borderBottom: 'none', whiteSpace: 'nowrap' }} data-testid="cn-total-amount">{formatSar(invoice.totalAmount)}</td>
            <td style={{ ...cell, color: '#fff', borderBottom: 'none' }}>{t === 'delivery' || standalone ? '' : sum(l => soldOf(l) || 0)}</td>
            <td style={{ ...cell, color: '#fff', borderBottom: 'none' }}>{t === 'delivery' ? '' : sum(l => retOf(l) || 0)}</td>
          </tr>
        </tbody>
      </table>
      <div style={{ display: 'flex', gap: 10, marginTop: 14, flexWrap: 'wrap' }}>
        <div style={{ flex: '1 1 220px', border: `2px solid ${CN_COLORS.teal}`, borderRadius: 10, padding: '8px 12px' }}>
          <div style={{ fontSize: 11.5, color: CN_COLORS.muted, fontWeight: 700 }}>{totalLabel}</div>
          <div style={{ fontSize: 18, fontWeight: 800, color: CN_COLORS.tealDark }}>{formatSar(invoice.totalAmount)}</div>
          <div style={{ fontSize: 11.5, color: CN_COLORS.muted }}>عدد القطع في هذه الفاتورة: {invoice.totalQty}</div>
        </div>
        {remainingAfter !== null && t !== 'delivery' && (
          <div style={{ flex: '1 1 220px', border: `1px solid ${CN_COLORS.border}`, borderRadius: 10, padding: '8px 12px' }}>
            <div style={{ fontSize: 11.5, color: CN_COLORS.muted, fontWeight: 700 }}>المتبقي لدى العميل حالياً</div>
            <div style={{ fontSize: 16, fontWeight: 800 }}>{remainingAfter} قطعة</div>
          </div>
        )}
      </div>
      {standalone && (
        <div style={{ fontSize: 11, color: CN_COLORS.muted, marginTop: 8 }}>
          سحب / مرتجع مستقل: بضاعة استُرجعت من العميل وغير مرتبطة بفاتورة تسليم. العدد = المرجع = الكمية المسحوبة، والإجمالي = سعر البيع × العدد.
        </div>
      )}
      {t !== 'delivery' && !standalone && (
        <div style={{ fontSize: 11, color: CN_COLORS.muted, marginTop: 8 }}>
          الإجمالي = سعر البيع × {t === 'sold' ? 'المباع' : 'المرجع'} في هذه الفاتورة. العدد = الكمية المسلَّمة في التصريف.
        </div>
      )}
      {invoice.notes ? <div style={{ fontSize: 12, marginTop: 10, padding: '8px 10px', background: '#FAF8FD', borderRadius: 8 }}>ملاحظات: {invoice.notes}</div> : null}
      <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 28, fontSize: 12, color: CN_COLORS.muted, fontWeight: 700 }}>
        <div>توقيع المسلِّم: ....................</div>
        <div>توقيع المستلِم: ....................</div>
      </div>
    </Shell>
  );
}

const fmtTotalsCells = (t: CnTotals) => [
  `${t.delivered.qty}`, formatSar(t.delivered.amount), `${t.sold.qty}`, formatSar(t.sold.amount),
  `${t.returned.qty}`, formatSar(t.returned.amount), `${t.remaining.qty}`, formatSar(t.remaining.amount),
];
const totalsHead = ['المسلَّم', 'قيمة المسلَّم', 'المباع', 'قيمة المباع', 'المرجع', 'قيمة المرجع', 'المتبقي', 'قيمة المتبقي'];

export function ReportDocument({ title, rowsByConsignment, rowsByProduct, totals, filterLabel, withdrawals = [], withdrawByProduct = [] }: {
  title: string; filterLabel: string; totals: CnTotals;
  rowsByConsignment: { c: Consignment; t: CnTotals }[]; rowsByProduct: ProductReportRow[];
  withdrawals?: CnInvoice[]; withdrawByProduct?: ProductWithdrawRow[];
}) {
  const wt = withdrawalTotals(withdrawals);
  const small = { ...cell, fontSize: 11, padding: '5px 4px' };
  const head = { ...headCell, fontSize: 11, padding: '6px 4px' };
  return (
    <Shell testId="cn-report-doc">
      <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 6 }}><BrandMark size={36} /></div>
      <div style={{ textAlign: 'center', fontSize: 19, fontWeight: 800, color: CN_COLORS.tealDark }}>{title}</div>
      <div style={{ textAlign: 'center', fontSize: 11.5, color: CN_COLORS.muted, marginBottom: 12 }}>{filterLabel}</div>
      <div style={{ fontWeight: 800, margin: '8px 0 6px' }}>حسب التصريف</div>
      <table style={{ width: '100%', borderCollapse: 'collapse' }}>
        <thead><tr><th style={head}>التصريف</th><th style={head}>العميل</th><th style={head}>التاريخ</th>{totalsHead.map(h => <th key={h} style={head}>{h}</th>)}</tr></thead>
        <tbody>
          {rowsByConsignment.map(({ c, t }, i) => (
            <tr key={c.id} style={{ background: i % 2 ? CN_COLORS.lavender : '#fff' }}>
              <td style={{ ...small, direction: 'ltr' }}>{c.number}</td><td style={small}>{c.customerName}</td><td style={small}>{c.date}</td>
              {fmtTotalsCells(t).map((v, k) => <td key={k} style={{ ...small, whiteSpace: 'nowrap' }}>{v}</td>)}
            </tr>
          ))}
          <tr style={{ background: CN_COLORS.teal }}>
            <td style={{ ...small, color: '#fff', fontWeight: 800 }} colSpan={3}>الإجمالي الكلي</td>
            {fmtTotalsCells(totals).map((v, k) => <td key={k} style={{ ...small, color: '#fff', fontWeight: 800, whiteSpace: 'nowrap' }}>{v}</td>)}
          </tr>
        </tbody>
      </table>
      <div style={{ fontWeight: 800, margin: '16px 0 6px' }}>حسب المنتج</div>
      <table style={{ width: '100%', borderCollapse: 'collapse' }}>
        <thead><tr><th style={head}>المنتج</th><th style={head}>باركود</th>{totalsHead.map(h => <th key={h} style={head}>{h}</th>)}</tr></thead>
        <tbody>
          {rowsByProduct.map((r, i) => (
            <tr key={r.productId} style={{ background: i % 2 ? CN_COLORS.lavender : '#fff' }}>
              <td style={{ ...small, fontWeight: 700 }}>{r.name}</td><td style={{ ...small, fontFamily: 'monospace', direction: 'ltr' }}>{r.barcode}</td>
              {fmtTotalsCells(r).map((v, k) => <td key={k} style={{ ...small, whiteSpace: 'nowrap' }}>{v}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
      {withdrawals.length > 0 && (
        <>
          <div style={{ fontWeight: 800, margin: '16px 0 6px' }}>السحب / المرتجع المستقل (غير مرتبط بتصريف)</div>
          <table style={{ width: '100%', borderCollapse: 'collapse' }} data-testid="cn-report-doc-withdrawals">
            <thead><tr><th style={head}>رقم السحب</th><th style={head}>العميل</th><th style={head}>التاريخ</th><th style={head}>المسحوب</th><th style={head}>قيمة المسحوب</th></tr></thead>
            <tbody>
              {withdrawals.map((w, i) => (
                <tr key={w.id} style={{ background: i % 2 ? CN_COLORS.lavender : '#fff' }}>
                  <td style={{ ...small, direction: 'ltr' }}>{w.number}</td><td style={small}>{w.customerName}</td><td style={small}>{w.date}</td>
                  <td style={small}>{w.totalQty}</td><td style={{ ...small, whiteSpace: 'nowrap' }}>{formatSar(w.totalAmount)}</td>
                </tr>
              ))}
              <tr style={{ background: CN_COLORS.teal }}>
                <td style={{ ...small, color: '#fff', fontWeight: 800 }} colSpan={3}>إجمالي السحب المستقل</td>
                <td style={{ ...small, color: '#fff', fontWeight: 800 }}>{wt.qty}</td><td style={{ ...small, color: '#fff', fontWeight: 800, whiteSpace: 'nowrap' }}>{formatSar(wt.amount)}</td>
              </tr>
            </tbody>
          </table>
          <table style={{ width: '100%', borderCollapse: 'collapse', marginTop: 8 }}>
            <thead><tr><th style={head}>المنتج</th><th style={head}>باركود</th><th style={head}>عدد المستندات</th><th style={head}>المسحوب</th><th style={head}>قيمة المسحوب</th></tr></thead>
            <tbody>
              {withdrawByProduct.map((r, i) => (
                <tr key={r.productId} style={{ background: i % 2 ? CN_COLORS.lavender : '#fff' }}>
                  <td style={{ ...small, fontWeight: 700 }}>{r.name}</td><td style={{ ...small, fontFamily: 'monospace', direction: 'ltr' }}>{r.barcode}</td>
                  <td style={small}>{r.documents}</td><td style={small}>{r.qty}</td><td style={{ ...small, whiteSpace: 'nowrap' }}>{formatSar(r.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </Shell>
  );
}

export function LabelsDocument({ products }: { products: { barcode: string; name: string; price: number }[] }) {
  return (
    <Shell testId="cn-labels-doc">
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 10 }}>
        {products.map(p => (
          <div key={p.barcode} style={{ border: `1px dashed ${CN_COLORS.border}`, borderRadius: 8, padding: '8px 6px', textAlign: 'center', breakInside: 'avoid' }}>
            <div style={{ fontWeight: 800, fontSize: 13, marginBottom: 2 }}>{p.name}</div>
            <BarcodeImage code={p.barcode} width={170} />
            <div style={{ fontWeight: 800, fontSize: 13, color: CN_COLORS.tealDark, marginTop: 2 }}>{formatSar(p.price)}</div>
          </div>
        ))}
      </div>
    </Shell>
  );
}
