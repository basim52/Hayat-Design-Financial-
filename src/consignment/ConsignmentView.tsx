/**
 * «فواتير التصريف»: a self-contained section for consignment sales from حياة ديزاين to a shop
 * (default مكتبة الحياة). It keeps its own products and sequential EAN-13 barcodes, its own
 * consignments, delivery / sold / return invoices, totals and reports, and never reads or writes
 * the app's other sections.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { format } from 'date-fns';
import {
  Package, Plus, Printer, PackageMinus, Download, Share2, X, Trash2, Edit, FileText, BarChart3, Boxes, ArrowRight, Search, Undo2, ShoppingBag, Tag,
} from 'lucide-react';
import { DialogModal, type DialogState } from '../components/ConfirmModal';
import { BarcodeImage, customerLabel, formatMoney, invoiceLabel, InvoiceDocument, LabelsDocument, ReportDocument, type CnLang, type EnNames } from './documents';
import { elementToPdfBlob, downloadBlob, printMountedDocument, shareOrDownloadPdf } from './exporting';
import { createFirestoreStore, createLocalStore, type CnState, type ConsignmentStore } from './store';
import {
  CnValidationError, consignmentStatus, consignmentTotals, DEFAULT_CUSTOMER, filterConsignments, formatSar, INVOICE_LABELS,
  productReport, productSortKey, remaining, applyInvoiceEdit, isEditableInvoice, type InvoiceEditInput, sectionTotals, validateMovement, filterWithdrawals, withdrawalTotals, productWithdrawalReport,
  type CnInvoice, type CnMovementType, type CnProduct, type Consignment, type CnTotals, type QtyAmount, type WithdrawalInput,
} from './logic';

const today = () => format(new Date(), 'yyyy-MM-dd');
const ALL = '__all__';

type Preview =
  | { kind: 'invoice'; invoiceId: string }
  | { kind: 'labels'; ids: string[] }
  | { kind: 'report'; filter: ReportFilter };
type ReportFilter = { customer: string; from: string; to: string };

export default function ConsignmentView({ user, services, settings }: { user: any; services: any; settings: any }) {
  const isGuest = !!user?.isLocalGuest || !services?.db;
  const store: ConsignmentStore = useMemo(
    () => (isGuest ? createLocalStore({ uid: user.uid, email: user.email }) : createFirestoreStore(services.db, { uid: user.uid, email: user.email })),
    [isGuest, user?.uid, user?.email, services?.db],
  );
  const [state, setState] = useState<CnState>({ products: [], consignments: [], invoices: [], ready: false });
  useEffect(() => store.subscribe(setState), [store]);

  const [tab, setTab] = useState<'consignments' | 'products' | 'reports'>('consignments');
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mobileDetail, setMobileDetail] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showWithdraw, setShowWithdraw] = useState(false);
  const [pickSold, setPickSold] = useState<Consignment[] | null>(null);
  const [editInv, setEditInv] = useState<string | null>(null);
  const [movement, setMovement] = useState<{ consignmentId: string; type: CnMovementType } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const storeName = settings?.storeName || 'حياة ديزاين';

  const consignments = useMemo(() => [...state.consignments].sort((a, b) => b.seq - a.seq), [state.consignments]);
  const products = useMemo(() => [...state.products].sort((a, b) => productSortKey(a) - productSortKey(b)), [state.products]);
  const totals = useMemo(() => sectionTotals(state.consignments), [state.consignments]);
  const withdrawals = useMemo(() => state.invoices.filter(i => i.type === 'withdraw').sort((a, b) => b.seq - a.seq), [state.invoices]);
  const customers = useMemo(() => [...new Set([DEFAULT_CUSTOMER, ...state.consignments.map(c => c.customerName), ...withdrawals.map(w => w.customerName)])], [state.consignments, withdrawals]);
  const selected = consignments.find(c => c.id === selectedId) || consignments[0] || null;

  useEffect(() => { if (toast) { const t = setTimeout(() => setToast(null), 3500); return () => clearTimeout(t); } }, [toast]);

  const run = async <T,>(fn: () => Promise<T>, ok?: (v: T) => void) => {
    try { const v = await fn(); ok?.(v); return v; } catch (err: any) {
      const denied = err?.code === 'permission-denied';
      setDialog({
        isOpen: true, type: 'alert', title: denied ? 'الصلاحيات غير مفعّلة بعد' : 'تعذّر الحفظ',
        message: denied ? 'قواعد قاعدة البيانات لهذا القسم لم تُنشر بعد. بعد اعتماد نشر القواعد سيعمل الحفظ.' :
          err instanceof CnValidationError ? err.details.join('\n') || err.message : String(err?.message || err),
      });
      return undefined;
    }
  };

  const openInvoice = (inv: CnInvoice) => setPreview({ kind: 'invoice', invoiceId: inv.id });

  /** Header «فاتورة مبيعات»: straight to the sold form when one consignment is open, else pick one. */
  const startSold = () => {
    const open = consignments.filter(c => consignmentStatus(c) === 'open');
    if (!open.length) {
      setDialog({
        isOpen: true, type: 'confirm', title: 'لا يوجد تصريف مفتوح',
        message: products.length
          ? 'فاتورة المبيعات تُصدر من تصريف فيه بضاعة متبقية لدى العميل. ابدأ بـ «تصريف جديد» لتسليم المنتجات أولاً.'
          : 'أضف منتجات التصريف أولاً، ثم أنشئ «تصريف جديد»، وبعدها تقدر تصدر فاتورة المبيعات.',
        confirmLabel: products.length ? 'تصريف جديد' : 'إضافة منتجات', cancelLabel: 'إغلاق',
        onConfirm: () => { if (products.length) { setTab('consignments'); setShowNew(true); } else setTab('products'); },
      });
      return;
    }
    if (open.length === 1) { openSoldFor(open[0]); return; }
    setPickSold(open);
  };
  const openSoldFor = (c: Consignment) => {
    setPickSold(null);
    setTab('consignments');
    setSelectedId(c.id);
    setMovement({ consignmentId: c.id, type: 'sold' });
  };

  return (
    <div className="space-y-5" data-testid="consignment-section">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-2xl font-bold text-hayat-navy flex items-center gap-2"><Boxes className="text-teal-700" size={26} /> فواتير التصريف</h2>
          <p className="text-xs sm:text-sm font-semibold text-slate-600 mt-1">قسم مستقل: منتجاته وباركوداته وحساباته وتقاريره منفصلة عن بقية أقسام النظام.</p>
        </div>
        <div className="grid grid-cols-2 gap-2 w-full sm:flex sm:flex-wrap sm:w-auto sm:self-auto sm:justify-end" data-testid="cn-header-actions">
          <button onClick={() => { setTab('consignments'); setShowNew(true); }} disabled={!products.length}
            className="inline-flex items-center justify-center gap-2 bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white font-bold text-sm px-4 py-2.5 rounded-xl shadow-sm cursor-pointer" data-testid="cn-new-btn">
            <Plus size={18} /> تصريف جديد
          </button>
          <button onClick={startSold} title="فاتورة مبيعات لتصريف مفتوح"
            className="inline-flex items-center justify-center gap-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm px-4 py-2.5 rounded-xl shadow-sm cursor-pointer" data-testid="cn-quick-sold-btn">
            <ShoppingBag size={18} /> فاتورة مبيعات
          </button>
          <button onClick={() => setShowWithdraw(true)} title="سحب بضاعة من العميل غير مرتبطة بفاتورة تسليم"
            className="col-span-2 inline-flex items-center justify-center gap-2 bg-amber-500 hover:bg-amber-600 text-white font-bold text-sm px-4 py-2.5 rounded-xl shadow-sm cursor-pointer" data-testid="cn-withdraw-btn">
            <PackageMinus size={18} /> سحب / مرتجع مستقل
          </button>
        </div>
      </header>

      {state.error && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 text-amber-900 text-sm font-bold p-3" data-testid="cn-error">
          {state.error === 'permission-denied' ? 'قواعد قاعدة البيانات لقسم التصريف لم تُنشر بعد، لذلك لا تظهر بياناته. بانتظار اعتماد نشر القواعد.' : `خطأ في تحميل بيانات التصريف: ${state.error}`}
        </div>
      )}

      <TotalsCards totals={totals} standalone={withdrawalTotals(withdrawals)} />

      <div className="grid grid-cols-3 gap-1.5 bg-white border border-hayat-border/60 rounded-2xl p-1.5 w-full lg:w-fit" role="tablist">
        {([
          ['consignments', 'التصريفات والفواتير', 'التصريفات', <FileText size={16} key="a" className="shrink-0" />],
          ['products', 'المنتجات والباركود', 'المنتجات', <Tag size={16} key="b" className="shrink-0" />],
          ['reports', 'تقارير التصريف', 'التقارير', <BarChart3 size={16} key="c" className="shrink-0" />],
        ] as const).map(([k, label, short, icon]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} data-testid={`cn-tab-${k}`}
            className={`min-w-0 whitespace-nowrap inline-flex items-center justify-center gap-1.5 px-2 lg:px-4 py-2 rounded-xl text-xs sm:text-sm font-bold cursor-pointer ${tab === k ? 'bg-teal-700 text-white' : 'text-slate-600 hover:bg-slate-100'}`}>
            {icon}<span className="lg:hidden truncate">{short}</span><span className="hidden lg:inline">{label}</span>
          </button>
        ))}
      </div>

      {!state.ready ? <div className="p-10 text-center text-sm font-bold text-slate-500">جاري تحميل بيانات التصريف...</div> : (
        <>
          {tab === 'products' && (
            <ProductsTab products={products} consignments={state.consignments} store={store} run={run} setDialog={setDialog} setToast={setToast}
              onPrintLabels={ids => setPreview({ kind: 'labels', ids })} />
          )}
          {tab === 'consignments' && (
            <div className="grid gap-4 lg:grid-cols-[250px_minmax(0,1fr)] xl:grid-cols-[minmax(0,0.9fr)_minmax(0,1.3fr)] items-start">
              <div className={`${mobileDetail ? 'hidden lg:block' : ''}`}>
                <ConsignmentList consignments={consignments} selectedId={selected?.id} hasProducts={!!products.length}
                  onSelect={id => { setSelectedId(id); setMobileDetail(true); }} onNew={() => setShowNew(true)} goProducts={() => setTab('products')} />
                {withdrawals.length > 0 && (
                  <WithdrawalList withdrawals={withdrawals} onOpen={openInvoice}
                    onDelete={w => setDialog({
                      isOpen: true, type: 'danger', title: 'حذف السحب', message: `حذف ${w.number}؟ رقمه لن يُعاد استخدامه.`, confirmLabel: 'نعم، احذف', cancelLabel: 'إلغاء',
                      onConfirm: () => run(() => store.deleteWithdrawal(w.id), () => setToast('تم حذف السحب')),
                    })} />
                )}
              </div>
              <div className={`${mobileDetail ? '' : 'hidden lg:block'}`}>
                {selected ? (
                  <ConsignmentDetail c={selected} invoices={state.invoices.filter(i => i.consignmentId === selected.id)}
                    onBack={() => setMobileDetail(false)} onOpenInvoice={openInvoice} onEditInvoice={inv => setEditInv(inv.id)}
                    onMovement={type => setMovement({ consignmentId: selected.id, type })}
                    onDelete={() => setDialog({
                      isOpen: true, type: 'danger', title: 'حذف التصريف', message: `سيُحذف التصريف ${selected.number} وكل فواتيره من هذا القسم فقط. متأكد؟`,
                      confirmLabel: 'نعم، احذف', cancelLabel: 'إلغاء',
                      onConfirm: () => run(() => store.deleteConsignment(selected.id), () => { setSelectedId(null); setMobileDetail(false); setToast('تم حذف التصريف'); }),
                    })} />
                ) : <EmptyCard text="اختر تصريفاً لعرض تفاصيله" />}
              </div>
            </div>
          )}
          {tab === 'reports' && <ReportsTab consignments={state.consignments} withdrawals={withdrawals} onPrint={filter => setPreview({ kind: 'report', filter })} />}
        </>
      )}

      {showNew && (
        <NewConsignmentModal products={products} customers={customers}
          onClose={() => setShowNew(false)}
          onSubmit={input => run(() => store.createConsignment(input), r => { setShowNew(false); setSelectedId(r.consignment.id); setMobileDetail(true); openInvoice(r.invoice); })} />
      )}
      {showWithdraw && (
        <WithdrawalModal products={products} customers={customers} store={store} run={run} setToast={setToast} onClose={() => setShowWithdraw(false)}
          onSubmit={input => run(() => store.createWithdrawal(input), inv => { setShowWithdraw(false); setTab('consignments'); openInvoice(inv); })} />
      )}
      {editInv && (() => {
        const inv = state.invoices.find(i => i.id === editInv);
        const c = inv && state.consignments.find(x => x.id === inv.consignmentId);
        if (!inv || !c) return null;
        return <EditInvoiceModal inv={inv} c={c} products={products} onClose={() => setEditInv(null)}
          onSubmit={input => run(() => store.editInvoice(inv.id, input), () => { setEditInv(null); setToast(`تم تعديل ${inv.number}`); openInvoice(inv); })} />;
      })()}
      {pickSold && <PickConsignmentModal open={pickSold} onClose={() => setPickSold(null)} onPick={openSoldFor} />}
      {movement && (() => {
        const c = state.consignments.find(x => x.id === movement.consignmentId);
        return c ? (
          <MovementModal c={c} type={movement.type} onClose={() => setMovement(null)}
            onSubmit={input => run(() => store.recordMovement(c.id, movement.type, input), inv => { setMovement(null); openInvoice(inv); })} />
        ) : null;
      })()}
      {preview && (
        <PreviewModal preview={preview} state={state} storeName={storeName} onClose={() => setPreview(null)} />
      )}
      {toast && <div className="fixed bottom-24 md:bottom-6 left-1/2 -translate-x-1/2 z-[130] bg-slate-900 text-white text-sm font-bold px-4 py-2.5 rounded-xl shadow-lg" role="status">{toast}</div>}
      <DialogModal dialog={dialog} onClose={() => setDialog(null)} />
    </div>
  );
}

/* ------------------------------ pieces ------------------------------ */

function TotalsCards({ totals, standalone }: { totals: CnTotals; standalone?: QtyAmount }) {
  const items = [
    { k: 'delivered', label: 'المسلَّم للعملاء', t: totals.delivered, cls: 'text-hayat-navy' },
    { k: 'sold', label: 'المباع (المستحق)', t: totals.sold, cls: 'text-emerald-700' },
    { k: 'returned', label: 'المرتجع', t: totals.returned, cls: 'text-rose-700' },
    { k: 'remaining', label: 'المتبقي لدى العملاء', t: totals.remaining, cls: 'text-teal-700' },
    ...(standalone ? [{ k: 'standalone', label: 'السحب المستقل', t: standalone, cls: 'text-amber-700' }] : []),
  ];
  return (
    <div className={`grid grid-cols-2 gap-2.5 sm:gap-3 ${standalone ? 'sm:grid-cols-3 xl:grid-cols-5' : 'lg:grid-cols-4'}`} data-testid="cn-totals">
      {items.map(i => (
        <div key={i.k} className={`bg-white border border-hayat-border/60 rounded-2xl p-3 sm:p-4 shadow-hayat ${i.k === 'standalone' ? 'col-span-2 sm:col-span-1' : ''}`}>
          <div className="text-[11px] sm:text-xs font-bold text-slate-500">{i.label}</div>
          <div className={`text-base sm:text-lg font-bold ${i.cls}`} data-testid={`cn-total-${i.k}`}>{formatSar(i.t.amount)}</div>
          <div className="text-[11px] font-semibold text-slate-500">{i.t.qty} قطعة</div>
        </div>
      ))}
    </div>
  );
}

function EmptyCard({ text, action }: { text: string; action?: React.ReactNode }) {
  return <div className="bg-white border border-dashed border-hayat-border rounded-2xl p-8 text-center text-sm font-bold text-slate-500 space-y-3"><p>{text}</p>{action}</div>;
}

function ProductsTab({ products, consignments, store, run, setDialog, setToast, onPrintLabels }: {
  products: CnProduct[]; consignments: Consignment[]; store: ConsignmentStore; run: any; setDialog: (d: DialogState) => void; setToast: (s: string) => void; onPrintLabels: (ids: string[]) => void;
}) {
  const EMPTY = { name: '', description: '', price: '', nameEn: '', descEn: '' };
  const [form, setForm] = useState(EMPTY);
  const [editing, setEditing] = useState<CnProduct | null>(null);
  const [busy, setBusy] = useState(false);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [q, setQ] = useState('');
  const used = (id: string) => consignments.some(c => c.lines.some(l => l.productId === id));
  const ql = q.toLowerCase();
  const shown = products.filter(p => !q || p.name.includes(q) || p.barcode.includes(q) || (p.description || '').includes(q) || (p.nameEn || '').toLowerCase().includes(ql));
  const allChecked = shown.length > 0 && shown.every(p => checked.has(p.id));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    const input = { name: form.name, description: form.description, price: Number(form.price), nameEn: form.nameEn, descEn: form.descEn };
    if (editing) {
      await run(() => store.updateProduct(editing.id, input), () => { setEditing(null); setForm(EMPTY); setToast('تم تعديل المنتج'); });
    } else {
      await run(() => store.addProduct(input), (p: CnProduct) => { setForm(EMPTY); setToast(`أُضيف «${p.name}» بالباركود ${p.barcode}`); });
    }
    setBusy(false);
  };

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,320px)_minmax(0,1fr)] items-start">
      <form onSubmit={submit} className="bg-white border border-hayat-border/60 rounded-2xl p-4 space-y-3 shadow-hayat lg:sticky lg:top-4" data-testid="cn-product-form">
        <h3 className="font-bold text-hayat-navy flex items-center gap-2"><Package size={18} className="text-teal-700" /> {editing ? `تعديل: ${editing.name}` : 'إضافة منتج للتصريف'}</h3>
        <Field label="اسم المنتج"><input required value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} className="cn-input" placeholder="مثال: ستيكر A5" data-testid="cn-p-name" /></Field>
        <Field label="الوصف"><input value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} className="cn-input" placeholder="اختياري" data-testid="cn-p-desc" /></Field>
        <Field label="سعر البيع (ر.س)"><input required type="number" inputMode="decimal" min="0" step="0.01" value={form.price} onChange={e => setForm({ ...form, price: e.target.value })} className="cn-input" placeholder="0.00" data-testid="cn-p-price" /></Field>
        <details className="rounded-xl border border-slate-200 px-3 py-2" open={!!(form.nameEn || form.descEn) || undefined}>
          <summary className="text-xs font-bold text-slate-600 cursor-pointer" data-testid="cn-p-en-toggle">الاسم بالإنجليزي (اختياري، للفاتورة الإنجليزية)</summary>
          <div className="space-y-2 mt-2" dir="ltr">
            <input value={form.nameEn} onChange={e => setForm({ ...form, nameEn: e.target.value })} className="cn-input text-left" placeholder="English name, e.g. Sticker" data-testid="cn-p-name-en" />
            <input value={form.descEn} onChange={e => setForm({ ...form, descEn: e.target.value })} className="cn-input text-left" placeholder="English description (optional)" data-testid="cn-p-desc-en" />
          </div>
        </details>
        <p className="text-[11px] font-semibold text-slate-500">{editing ? `الباركود ثابت: ${editing.barcode}` : 'يُعطى المنتج باركود EAN-13 متسلسلاً تلقائياً، ولا يتكرر أبداً.'}</p>
        <div className="flex gap-2">
          <button type="submit" disabled={busy} className="flex-1 bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white font-bold text-sm py-2.5 rounded-xl cursor-pointer" data-testid="cn-p-submit">{editing ? 'حفظ التعديل' : 'إضافة + باركود'}</button>
          {editing && <button type="button" onClick={() => { setEditing(null); setForm(EMPTY); }} className="px-4 bg-slate-100 font-bold text-sm rounded-xl cursor-pointer">إلغاء</button>}
        </div>
      </form>

      <div className="bg-white border border-hayat-border/60 rounded-2xl p-3 sm:p-4 shadow-hayat space-y-3 min-w-0">
        <div className="flex flex-wrap items-center gap-2 justify-between">
          <h3 className="font-bold text-hayat-navy">منتجات التصريف ({products.length})</h3>
          <button onClick={() => onPrintLabels([...checked].filter(id => products.some(p => p.id === id)))} disabled={!checked.size}
            className="inline-flex items-center gap-1.5 text-xs font-bold px-3 py-2 rounded-xl bg-purple-50 text-purple-900 disabled:opacity-50 cursor-pointer" data-testid="cn-print-labels">
            <Printer size={15} /> طباعة ملصقات الباركود ({checked.size})
          </button>
        </div>
        {products.length > 0 && (
          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex items-center gap-2 text-sm font-bold text-slate-700 cursor-pointer">
              <input type="checkbox" checked={allChecked} onChange={() => setChecked(allChecked ? new Set() : new Set(shown.map(p => p.id)))} className="w-4 h-4 accent-teal-700" data-testid="cn-labels-all" /> الجميع
            </label>
            <div className="relative flex-1 min-w-[160px]"><Search size={15} className="absolute right-3 top-2.5 text-slate-400" /><input value={q} onChange={e => setQ(e.target.value)} placeholder="بحث بالاسم أو الباركود" className="cn-input !pr-9 !py-2" /></div>
          </div>
        )}
        {!products.length ? <EmptyCard text="لا توجد منتجات بعد. أضف أول منتج ليأخذ باركوده." /> : (
          <ul className="grid gap-2 grid-cols-[repeat(auto-fill,minmax(min(100%,300px),1fr))]" data-testid="cn-product-list">
            {shown.map(p => (
              <li key={p.id} className="border border-hayat-border/60 rounded-xl p-3 flex gap-3 items-center" data-testid="cn-product-row">
                <input type="checkbox" checked={checked.has(p.id)} onChange={() => { const s = new Set(checked); s.has(p.id) ? s.delete(p.id) : s.add(p.id); setChecked(s); }} className="w-4 h-4 accent-teal-700 shrink-0" aria-label={`اختيار ${p.name}`} />
                <div className="min-w-0 flex-1">
                  <div className="font-bold text-sm text-slate-900 truncate" data-testid="cn-product-name">{p.name}</div>
                  {p.nameEn && <div className="text-[11px] text-slate-500 truncate" dir="ltr" style={{ textAlign: 'right' }} data-testid="cn-product-name-en">{p.nameEn}</div>}
                  {p.legacy && <span className="inline-block whitespace-nowrap text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200" title="باركود مستورد من فاتورة سابقة، محفوظ كما هو" data-testid="cn-legacy-badge">باركود مستورد</span>}
                  {p.description && <div className="text-[11px] text-slate-500 truncate">{p.description}</div>}
                  <div className="text-sm font-bold text-teal-800 mt-0.5">{formatSar(p.price)}</div>
                  <div className="flex gap-1 mt-1">
                    <button onClick={() => { setEditing(p); setForm({ name: p.name, description: p.description || '', price: String(p.price), nameEn: p.nameEn || '', descEn: p.descEn || '' }); }} className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer" aria-label="تعديل"><Edit size={15} /></button>
                    <button onClick={() => used(p.id)
                      ? setDialog({ isOpen: true, type: 'alert', title: 'لا يمكن الحذف', message: 'المنتج مستخدم في تصريف سابق. الباركود محفوظ له ولا يُعاد استخدامه.' })
                      : setDialog({ isOpen: true, type: 'danger', title: 'حذف المنتج', message: `حذف «${p.name}»؟ رقم باركوده لن يُعطى لأي منتج آخر.`, confirmLabel: 'احذف', cancelLabel: 'إلغاء', onConfirm: () => run(() => store.deleteProduct(p.id)) })}
                      className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50 cursor-pointer" aria-label="حذف"><Trash2 size={15} /></button>
                  </div>
                </div>
                <div className="shrink-0 w-[128px]"><BarcodeImage code={p.barcode} width={128} /></div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="block"><span className="block text-xs font-bold text-slate-600 mb-1">{label}</span>{children}</label>;
}

function StatusBadge({ c }: { c: Consignment }) {
  const closed = consignmentStatus(c) === 'closed';
  return <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md ${closed ? 'bg-slate-100 text-slate-600' : 'bg-teal-50 text-teal-800'}`}>{closed ? 'مُقفل' : 'مفتوح'}</span>;
}

function ConsignmentList({ consignments, selectedId, onSelect, onNew, hasProducts, goProducts }: {
  consignments: Consignment[]; selectedId?: string; onSelect: (id: string) => void; onNew: () => void; hasProducts: boolean; goProducts: () => void;
}) {
  if (!consignments.length) {
    return <EmptyCard text={hasProducts ? 'لا توجد تصريفات بعد.' : 'ابدأ بإضافة المنتجات ليأخذ كل منتج باركوده، ثم أنشئ أول تصريف.'}
      action={hasProducts
        ? <button onClick={onNew} className="bg-teal-700 text-white font-bold text-sm px-4 py-2 rounded-xl cursor-pointer">تصريف جديد</button>
        : <button onClick={goProducts} className="bg-teal-700 text-white font-bold text-sm px-4 py-2 rounded-xl cursor-pointer">إضافة منتجات</button>} />;
  }
  return (
    <ul className="space-y-2" data-testid="cn-list">
      {consignments.map(c => {
        const t = consignmentTotals(c);
        return (
          <li key={c.id}>
            <button onClick={() => onSelect(c.id)} data-testid="cn-list-item"
              className={`w-full text-right bg-white border rounded-2xl p-3 shadow-hayat cursor-pointer transition ${selectedId === c.id ? 'border-teal-600 ring-2 ring-teal-100' : 'border-hayat-border/60 hover:border-teal-300'}`}>
              <div className="flex items-center justify-between gap-2">
                <div className="font-bold text-sm text-slate-900">{c.customerName}</div>
                <StatusBadge c={c} />
              </div>
              <div className="text-[11px] font-semibold text-slate-500 mt-0.5"><span dir="ltr">{c.number}</span> · {c.date}</div>
              <div className="grid grid-cols-4 gap-1 mt-2 text-center">
                {[['مسلَّم', t.delivered.qty], ['مباع', t.sold.qty], ['مرجع', t.returned.qty], ['متبقي', t.remaining.qty]].map(([l, v]) => (
                  <div key={l as string} className="bg-slate-50 rounded-lg py-1"><div className="text-[10px] text-slate-500 font-bold">{l}</div><div className="text-sm font-bold">{v}</div></div>
                ))}
              </div>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function ConsignmentDetail({ c, invoices, onBack, onOpenInvoice, onEditInvoice, onMovement, onDelete }: {
  c: Consignment; invoices: CnInvoice[]; onBack: () => void; onOpenInvoice: (i: CnInvoice) => void; onEditInvoice: (i: CnInvoice) => void; onMovement: (t: CnMovementType) => void; onDelete: () => void;
}) {
  const t = consignmentTotals(c);
  const open = t.remaining.qty > 0;
  const sortedInv = [...invoices].sort((a, b) => (a.date === b.date ? (a.type === 'delivery' ? -1 : 1) : a.date < b.date ? -1 : 1));
  return (
    <div className="bg-white border border-hayat-border/60 rounded-2xl p-3 sm:p-4 shadow-hayat space-y-4 min-w-0" data-testid="cn-detail">
      <button onClick={onBack} className="lg:hidden inline-flex items-center gap-1 text-xs font-bold text-teal-800 cursor-pointer"><ArrowRight size={15} /> كل التصريفات</button>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="font-bold text-lg text-hayat-navy">{c.customerName} <StatusBadge c={c} /></div>
          <div className="text-xs font-semibold text-slate-500"><span dir="ltr">{c.number}</span> · {c.date}{c.notes ? ` · ${c.notes}` : ''}</div>
        </div>
        <button onClick={onDelete} className="p-2 rounded-lg text-rose-500 hover:bg-rose-50 cursor-pointer" aria-label="حذف التصريف"><Trash2 size={16} /></button>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
        <button onClick={() => onOpenInvoice(sortedInv.find(i => i.type === 'delivery')!)} disabled={!sortedInv.some(i => i.type === 'delivery')}
          className="inline-flex items-center justify-center gap-1.5 bg-purple-50 text-purple-900 font-bold text-xs sm:text-sm py-2.5 rounded-xl cursor-pointer" data-testid="cn-open-delivery"><FileText size={16} /> فاتورة التسليم</button>
        <button onClick={() => onMovement('sold')} disabled={!open} className="inline-flex items-center justify-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold text-xs sm:text-sm py-2.5 rounded-xl cursor-pointer" data-testid="cn-sold-btn"><ShoppingBag size={16} /> فاتورة مبيعات</button>
        <button onClick={() => onMovement('return')} disabled={!open} className="col-span-2 sm:col-span-1 inline-flex items-center justify-center gap-1.5 bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white font-bold text-xs sm:text-sm py-2.5 rounded-xl cursor-pointer" data-testid="cn-return-btn"><Undo2 size={16} /> فاتورة مرتجع</button>
      </div>
      <div className="overflow-x-auto -mx-1">
        <table className="w-full text-[13px] min-w-[340px]" data-testid="cn-lines">
          <thead><tr className="bg-teal-700 text-white text-xs">
            {['المنتج', 'السعر', 'المسلَّم', 'المباع', 'المرجع', 'المتبقي'].map(h => <th key={h} className="py-2 px-1.5 font-bold text-center whitespace-nowrap first:rounded-tr-lg last:rounded-tl-lg">{h}</th>)}
          </tr></thead>
          <tbody>
            {c.lines.map((l, i) => (
              <tr key={l.productId} className={i % 2 ? 'bg-purple-50/60' : ''}>
                <td className="py-2 px-1.5 font-bold"><div>{l.name}</div><div className="text-[10px] font-mono text-slate-500" dir="ltr">{l.barcode}</div></td>
                <td className="py-2 px-1.5 text-center whitespace-nowrap">{formatSar(l.price)}</td>
                <td className="py-2 px-1.5 text-center">{l.delivered}</td>
                <td className="py-2 px-1.5 text-center text-emerald-700 font-bold">{l.sold}</td>
                <td className="py-2 px-1.5 text-center text-rose-700 font-bold">{l.returned}</td>
                <td className="py-2 px-1.5 text-center font-bold" data-testid="cn-line-remaining">{remaining(l)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="grid grid-cols-2 gap-2 text-xs">
        <MiniTotal label="قيمة المسلَّم" t={t.delivered} />
        <MiniTotal label="قيمة المباع (المستحق)" t={t.sold} cls="text-emerald-700" />
        <MiniTotal label="قيمة المرتجع" t={t.returned} cls="text-rose-700" />
        <MiniTotal label="قيمة المتبقي" t={t.remaining} cls="text-teal-700" />
      </div>
      <div>
        <h4 className="font-bold text-sm text-hayat-navy mb-2">فواتير هذا التصريف</h4>
        <ul className="space-y-1.5" data-testid="cn-invoice-list">
          {sortedInv.map(inv => (
            <li key={inv.id} className="flex items-center justify-between gap-2 border border-hayat-border/50 rounded-xl px-3 py-2">
              <div className="min-w-0">
                <div className="text-sm font-bold">{INVOICE_LABELS[inv.type]}</div>
                <div className="text-[11px] text-slate-500 font-semibold"><span dir="ltr">{inv.number}</span> · {inv.date} · {inv.totalQty} قطعة · {formatSar(inv.totalAmount)}{inv.editRev ? ' · معدَّلة' : ''}</div>
              </div>
              <div className="flex gap-1.5 shrink-0">
              {isEditableInvoice(inv) && <button onClick={() => onEditInvoice(inv)} className="text-xs font-bold px-3 py-1.5 rounded-lg bg-amber-50 text-amber-900 border border-amber-200 hover:bg-amber-100 cursor-pointer inline-flex items-center gap-1" data-testid={`cn-edit-${inv.type}`}><Edit size={13} /> تعديل</button>}
              <button onClick={() => onOpenInvoice(inv)} className="shrink-0 text-xs font-bold px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 cursor-pointer" data-testid={`cn-view-${inv.type}`}>عرض</button>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function MiniTotal({ label, t, cls = 'text-hayat-navy' }: { label: string; t: { qty: number; amount: number }; cls?: string }) {
  return <div className="bg-slate-50 rounded-xl p-2.5"><div className="font-bold text-slate-500">{label}</div><div className={`text-sm font-bold ${cls}`}>{formatSar(t.amount)}</div><div className="text-slate-500">{t.qty} قطعة</div></div>;
}

/* ------------------------------ modals ------------------------------ */

function Modal({ title, onClose, children, footer, wide, testId }: { title: string; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode; wide?: boolean; testId?: string }) {
  return (
    <div className="fixed inset-0 z-[110] flex items-stretch sm:items-center justify-center sm:p-4 bg-slate-900/60 backdrop-blur-sm" data-testid={testId}>
      <div className={`bg-white w-full ${wide ? 'sm:max-w-5xl' : 'sm:max-w-2xl'} sm:rounded-2xl shadow-xl flex flex-col max-h-[100dvh] sm:max-h-[94dvh]`}>
        <div className="flex items-center justify-between px-4 py-3 border-b border-slate-100 shrink-0">
          <h3 className="font-bold text-hayat-navy text-base">{title}</h3>
          <button onClick={onClose} className="p-2 rounded-lg hover:bg-slate-100 cursor-pointer" aria-label="إغلاق"><X size={18} /></button>
        </div>
        <div className="overflow-y-auto px-4 py-3 flex-1 min-h-0">{children}</div>
        {footer && <div className="px-4 py-3 border-t border-slate-100 shrink-0 bg-white sm:rounded-b-2xl">{footer}</div>}
      </div>
    </div>
  );
}

function NewConsignmentModal({ products, customers, onClose, onSubmit }: {
  products: CnProduct[]; customers: string[]; onClose: () => void; onSubmit: (i: { customerName: string; date: string; notes: string; items: { productId: string; qty: number }[] }) => Promise<any>;
}) {
  const [customerName, setCustomer] = useState(DEFAULT_CUSTOMER);
  const [date, setDate] = useState(today());
  const [notes, setNotes] = useState('');
  const [qty, setQty] = useState<Record<string, string>>({});
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const picked = products.filter(p => Number(qty[p.id]) > 0);
  const allPicked = products.length > 0 && products.every(p => qty[p.id] !== undefined);
  const totalQty = picked.reduce((s, p) => s + Number(qty[p.id]), 0);
  const totalAmount = picked.reduce((s, p) => s + Number(qty[p.id]) * p.price, 0);
  const shown = products.filter(p => !q || p.name.includes(q) || p.barcode.includes(q));
  const toggle = (id: string) => setQty(prev => { const n = { ...prev }; if (n[id] !== undefined) delete n[id]; else n[id] = '1'; return n; });
  const toggleAll = () => setQty(allPicked ? {} : Object.fromEntries(products.map(p => [p.id, qty[p.id] ?? '1'])));

  const submit = async () => {
    if (busy) return;
    setBusy(true);
    await onSubmit({ customerName, date, notes, items: products.filter(p => qty[p.id] !== undefined).map(p => ({ productId: p.id, qty: Number(qty[p.id]) })) });
    setBusy(false);
  };

  return (
    <Modal title="تصريف جديد: فاتورة تسليم" onClose={onClose} wide testId="cn-new-modal"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-sm font-bold text-slate-700">الإجمالي: <span data-testid="cn-new-total-qty">{totalQty}</span> قطعة · <span className="text-teal-800">{formatSar(totalAmount)}</span></div>
          <div className="flex gap-2">
            <button onClick={onClose} className="px-4 py-2.5 rounded-xl bg-slate-100 font-bold text-sm cursor-pointer">إلغاء</button>
            <button onClick={submit} disabled={busy || !picked.length} className="px-5 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white font-bold text-sm cursor-pointer" data-testid="cn-new-submit">إصدار فاتورة التسليم</button>
          </div>
        </div>
      }>
      <div className="grid gap-3 sm:grid-cols-3 mb-3">
        <Field label="العميل">
          <input list="cn-customers" value={customerName} onChange={e => setCustomer(e.target.value)} className="cn-input" data-testid="cn-new-customer" />
          <datalist id="cn-customers">{customers.map(c => <option key={c} value={c} />)}</datalist>
        </Field>
        <Field label="تاريخ التسليم"><input type="date" value={date} onChange={e => setDate(e.target.value)} className="cn-input" /></Field>
        <Field label="ملاحظات"><input value={notes} onChange={e => setNotes(e.target.value)} className="cn-input" placeholder="اختياري" /></Field>
      </div>
      <div className="flex flex-wrap items-center gap-3 mb-2">
        <label className="inline-flex items-center gap-2 text-sm font-bold cursor-pointer"><input type="checkbox" checked={allPicked} onChange={toggleAll} className="w-4 h-4 accent-teal-700" data-testid="cn-new-all" /> الجميع</label>
        <div className="relative flex-1 min-w-[160px]"><Search size={15} className="absolute right-3 top-2.5 text-slate-400" /><input value={q} onChange={e => setQ(e.target.value)} placeholder="بحث بالاسم أو الباركود" className="cn-input !pr-9 !py-2" /></div>
      </div>
      <ul className="grid gap-2 md:grid-cols-2">
        {shown.map(p => {
          const on = qty[p.id] !== undefined;
          return (
            <li key={p.id} className={`flex items-center gap-2 border rounded-xl p-2.5 ${on ? 'border-teal-500 bg-teal-50/40' : 'border-hayat-border/60'}`} data-testid="cn-new-row">
              <input type="checkbox" checked={on} onChange={() => toggle(p.id)} className="w-4 h-4 accent-teal-700 shrink-0" aria-label={`اختيار ${p.name}`} />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-bold truncate">{p.name}</div>
                <div className="text-[11px] text-slate-500"><span dir="ltr" className="font-mono">{p.barcode}</span> · {formatSar(p.price)}</div>
              </div>
              <input type="number" inputMode="numeric" min="1" step="1" value={qty[p.id] ?? ''} placeholder="العدد" disabled={!on}
                onChange={e => setQty({ ...qty, [p.id]: e.target.value })} className="cn-input !w-20 !py-1.5 text-center" aria-label={`عدد ${p.name}`} data-testid="cn-new-qty" />
            </li>
          );
        })}
      </ul>
    </Modal>
  );
}

function MovementModal({ c, type, onClose, onSubmit }: { c: Consignment; type: CnMovementType; onClose: () => void; onSubmit: (i: { date: string; notes: string; qty: Record<string, number> }) => Promise<any> }) {
  const [date, setDate] = useState(today());
  const [notes, setNotes] = useState('');
  const [qty, setQty] = useState<Record<string, string>>(() => (type === 'return' ? Object.fromEntries(c.lines.map(l => [l.productId, String(remaining(l))])) : {}));
  const [busy, setBusy] = useState(false);
  const parsed = Object.fromEntries(Object.entries(qty).filter(([, v]) => v !== '').map(([k, v]) => [k, Number(v)]));
  const errors = validateMovement(c.lines, parsed);
  const hasQty = Object.values(parsed).some(v => v > 0);
  const totalQty = Object.values(parsed).reduce((s, v) => s + (v > 0 ? v : 0), 0);
  const totalAmount = c.lines.reduce((s, l) => s + (parsed[l.productId] > 0 ? parsed[l.productId] * l.price : 0), 0);
  const isSold = type === 'sold';

  return (
    <Modal title={isSold ? `فاتورة مبيعات · ${c.number}` : `فاتورة مرتجع · ${c.number}`} onClose={onClose} wide testId="cn-movement-modal"
      footer={
        <div className="space-y-2">
          {hasQty && errors.length > 0 && <div className="text-xs font-bold text-rose-700" data-testid="cn-move-error">{errors[0]}</div>}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-sm font-bold">{isSold ? 'المباع' : 'المرتجع'}: {totalQty} قطعة · <span className={isSold ? 'text-emerald-700' : 'text-rose-700'}>{formatSar(totalAmount)}</span></div>
            <div className="flex gap-2">
              <button onClick={onClose} className="px-4 py-2.5 rounded-xl bg-slate-100 font-bold text-sm cursor-pointer">إلغاء</button>
              <button disabled={busy || !hasQty || errors.length > 0} onClick={async () => { setBusy(true); await onSubmit({ date, notes, qty: parsed }); setBusy(false); }}
                className={`px-5 py-2.5 rounded-xl text-white font-bold text-sm disabled:opacity-50 cursor-pointer ${isSold ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-rose-600 hover:bg-rose-700'}`} data-testid="cn-move-submit">
                {isSold ? 'إصدار فاتورة المبيعات' : 'إصدار فاتورة المرتجع'}
              </button>
            </div>
          </div>
        </div>
      }>
      <p className="text-xs font-semibold text-slate-600 mb-3">{isSold ? 'اكتب عدد ما بيع من كل منتج. لا يمكن أن يتجاوز المتبقي لدى العميل.' : 'المرتجع هو البضاعة التي لم تُبع وعادت. تمت تعبئة المتبقي تلقائياً، عدّله إذا لزم.'}</p>
      <div className="grid gap-3 sm:grid-cols-2 mb-3">
        <Field label="التاريخ"><input type="date" value={date} onChange={e => setDate(e.target.value)} className="cn-input" /></Field>
        <Field label="ملاحظات"><input value={notes} onChange={e => setNotes(e.target.value)} className="cn-input" placeholder="اختياري" /></Field>
      </div>
      <div className="flex gap-2 mb-2">
        <button onClick={() => setQty(Object.fromEntries(c.lines.map(l => [l.productId, String(remaining(l))])))} className="text-xs font-bold px-3 py-1.5 rounded-lg bg-teal-50 text-teal-800 cursor-pointer" data-testid="cn-move-fill">الجميع = كامل المتبقي</button>
        <button onClick={() => setQty({})} className="text-xs font-bold px-3 py-1.5 rounded-lg bg-slate-100 cursor-pointer">تصفير</button>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm min-w-[480px]">
          <thead><tr className="bg-teal-700 text-white text-xs">{['المنتج', 'المسلَّم', 'المباع', 'المرجع', 'المتبقي', isSold ? 'المباع الآن' : 'المرجع الآن'].map(h => <th key={h} className="py-2 px-2 text-center">{h}</th>)}</tr></thead>
          <tbody>
            {c.lines.map((l, i) => {
              const rem = remaining(l);
              const v = parsed[l.productId];
              const bad = v !== undefined && (!Number.isInteger(v) || v < 0 || v > rem);
              return (
                <tr key={l.productId} className={i % 2 ? 'bg-purple-50/60' : ''}>
                  <td className="py-1.5 px-2 font-bold">{l.name}</td>
                  <td className="text-center">{l.delivered}</td><td className="text-center">{l.sold}</td><td className="text-center">{l.returned}</td>
                  <td className="text-center font-bold">{rem}</td>
                  <td className="py-1.5 px-2 text-center">
                    <input type="number" inputMode="numeric" min="0" max={rem} step="1" disabled={rem === 0} value={qty[l.productId] ?? ''}
                      onChange={e => setQty({ ...qty, [l.productId]: e.target.value })}
                      className={`cn-input !w-20 !py-1.5 text-center ${bad ? '!border-rose-500 !bg-rose-50' : ''}`} aria-label={`كمية ${l.name}`} data-testid="cn-move-qty" />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Modal>
  );
}

/** Edits an existing delivery or sold invoice in place: same number, consignment recalculated. */
function EditInvoiceModal({ inv, c, products, onClose, onSubmit }: {
  inv: CnInvoice; c: Consignment; products: CnProduct[]; onClose: () => void; onSubmit: (i: InvoiceEditInput) => Promise<any>;
}) {
  const isDelivery = inv.type === 'delivery';
  const [date, setDate] = useState(inv.date);
  const [notes, setNotes] = useState(inv.notes || '');
  const [rows, setRows] = useState(() => inv.lines.map(l => ({ productId: l.productId, qty: String(l.qty), price: String(l.price) })));
  const [busy, setBusy] = useState(false);
  const nameOf = (pid: string) => c.lines.find(l => l.productId === pid)?.name || products.find(p => p.id === pid)?.name || pid;
  const lineOf = (pid: string) => c.lines.find(l => l.productId === pid);
  const addable = (isDelivery ? products.map(p => ({ id: p.id, name: p.name, price: p.price })) : c.lines.map(l => ({ id: l.productId, name: l.name, price: l.price })))
    .filter(p => !rows.some(r => r.productId === p.id));
  const input: InvoiceEditInput = { date, notes, items: rows.map(r => ({ productId: r.productId, qty: r.qty === '' ? 0 : Number(r.qty), price: r.price === '' ? NaN : Number(r.price) })) };
  let errors: string[] = [];
  let preview: ReturnType<typeof applyInvoiceEdit> | null = null;
  try { preview = applyInvoiceEdit(c, inv, products, input); } catch (e: any) { errors = e?.details?.length ? e.details : [String(e?.message || e)]; }
  const total = preview ? invoiceTotalsOf(preview.invoiceLines) : null;
  const set = (i: number, k: 'qty' | 'price', v: string) => setRows(rows.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  return (
    <Modal title={`تعديل ${INVOICE_LABELS[inv.type]} · ${inv.number}`} onClose={onClose} wide testId="cn-edit-modal"
      footer={
        <div className="space-y-2">
          {errors.length > 0 && <div className="text-xs font-bold text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2" data-testid="cn-edit-error">{errors[0]}</div>}
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="text-sm font-bold text-slate-700">الإجمالي الجديد: <span data-testid="cn-edit-total">{total ? `${total.totalQty} قطعة · ${formatSar(total.totalAmount)}` : '—'}</span></div>
            <div className="flex gap-2">
              <button onClick={onClose} className="px-4 py-2.5 rounded-xl bg-slate-100 font-bold text-sm cursor-pointer">إلغاء</button>
              <button disabled={busy || !preview} onClick={async () => { setBusy(true); await onSubmit(input); setBusy(false); }}
                className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 disabled:opacity-50 text-white font-bold text-sm cursor-pointer" data-testid="cn-edit-save">حفظ التعديل</button>
            </div>
          </div>
        </div>
      }>
      <p className="text-xs font-semibold text-slate-600 mb-3">رقم الفاتورة يبقى كما هو ({inv.number})، ويُعاد حساب التصريف {c.number} تلقائياً.{isDelivery ? ' لا تقل الكمية المسلَّمة عن المباع + المرجع.' : ' لا تزيد الكمية عن المتاح للبيع.'}</p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-3">
        <Field label="التاريخ"><input type="date" value={date} onChange={e => setDate(e.target.value)} className="cn-input" data-testid="cn-edit-date" /></Field>
        <Field label="ملاحظات"><input value={notes} onChange={e => setNotes(e.target.value)} className="cn-input" placeholder="اختياري" /></Field>
      </div>
      <ul className="space-y-2" data-testid="cn-edit-rows">
        {rows.map((r, i) => {
          const l = lineOf(r.productId);
          const hint = l ? (isDelivery ? `مباع ${l.sold} · مرجع ${l.returned}` : `مسلَّم ${l.delivered} · مرجع ${l.returned}`) : 'منتج جديد';
          return (
            <li key={r.productId} className="flex flex-wrap sm:flex-nowrap items-center gap-2 border border-hayat-border/60 rounded-xl p-2.5" data-testid="cn-edit-row">
              <div className="min-w-0 flex-1 basis-full sm:basis-auto">
                <div className="font-bold text-sm truncate">{nameOf(r.productId)}</div>
                <div className="text-[11px] text-slate-500">{hint}</div>
              </div>
              <label className="text-[11px] font-bold text-slate-500 flex items-center gap-1">العدد
                <input type="number" inputMode="numeric" min="0" step="1" value={r.qty} onChange={e => set(i, 'qty', e.target.value)} className="cn-input !w-20 !py-1.5 text-center" data-testid="cn-edit-qty" /></label>
              <label className="text-[11px] font-bold text-slate-500 flex items-center gap-1">السعر
                <input type="number" inputMode="decimal" min="0" step="0.01" value={r.price} onChange={e => set(i, 'price', e.target.value)} className="cn-input !w-24 !py-1.5 text-center" data-testid="cn-edit-price" /></label>
              <button onClick={() => setRows(rows.filter((_, j) => j !== i))} className="p-2 rounded-lg text-rose-500 hover:bg-rose-50 cursor-pointer" aria-label={`حذف ${nameOf(r.productId)}`} data-testid="cn-edit-remove"><Trash2 size={15} /></button>
            </li>
          );
        })}
      </ul>
      {addable.length > 0 && (
        <div className="mt-3 flex items-center gap-2">
          <select className="cn-input flex-1" defaultValue="" onChange={e => { const p = addable.find(x => x.id === e.target.value); if (p) setRows([...rows, { productId: p.id, qty: '1', price: String(p.price) }]); e.target.value = ''; }} data-testid="cn-edit-add">
            <option value="">+ إضافة منتج للفاتورة…</option>
            {addable.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </div>
      )}
    </Modal>
  );
}

const invoiceTotalsOf = (lines: { qty: number; price: number }[]) => ({ totalQty: lines.reduce((s, l) => s + l.qty, 0), totalAmount: Math.round(lines.reduce((s, l) => s + l.qty * l.price, 0) * 100) / 100 });

/** Picks which open consignment the header «فاتورة مبيعات» is for (default: latest for مكتبة الحياة). */
function PickConsignmentModal({ open, onClose, onPick }: { open: Consignment[]; onClose: () => void; onPick: (c: Consignment) => void }) {
  const sorted = [...open].sort((a, b) => b.seq - a.seq);
  const [id, setId] = useState(() => (sorted.find(c => c.customerName === DEFAULT_CUSTOMER) || sorted[0]).id);
  const chosen = sorted.find(c => c.id === id) || sorted[0];
  return (
    <Modal title="فاتورة مبيعات: اختر التصريف" onClose={onClose} testId="cn-pick-sold-modal"
      footer={
        <div className="flex gap-2 justify-end">
          <button onClick={onClose} className="px-4 py-2.5 rounded-xl bg-slate-100 font-bold text-sm cursor-pointer">إلغاء</button>
          <button onClick={() => onPick(chosen)} className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm cursor-pointer" data-testid="cn-pick-sold-continue">متابعة لفاتورة المبيعات</button>
        </div>
      }>
      <p className="text-xs font-semibold text-slate-600 mb-3">التصريفات المفتوحة (فيها بضاعة متبقية لدى العميل):</p>
      <ul className="space-y-2">
        {sorted.map(c => {
          const t = consignmentTotals(c);
          const on = c.id === chosen.id;
          return (
            <li key={c.id}>
              <label className={`flex items-center gap-3 border rounded-xl p-3 cursor-pointer ${on ? 'border-emerald-500 bg-emerald-50/50' : 'border-hayat-border/60'}`} data-testid="cn-pick-sold-row">
                <input type="radio" name="cn-pick-sold" checked={on} onChange={() => setId(c.id)} className="w-4 h-4 accent-emerald-600 shrink-0" />
                <div className="min-w-0 flex-1">
                  <div className="font-bold text-sm text-slate-900 truncate">{c.customerName}</div>
                  <div className="text-[11px] text-slate-500" dir="ltr" style={{ textAlign: 'right' }}>{c.number} · {c.date}</div>
                </div>
                <div className="text-left shrink-0">
                  <div className="text-[11px] text-slate-500">المتبقي</div>
                  <div className="font-bold text-sm text-teal-800">{t.remaining.qty} قطعة</div>
                </div>
              </label>
            </li>
          );
        })}
      </ul>
    </Modal>
  );
}

/** Shows an A4 document scaled to fit, with print / PDF / share actions that use the unscaled copy. */
function PreviewModal({ preview, state, storeName, onClose }: { preview: Preview; state: CnState; storeName: string; onClose: () => void }) {
  const exportRef = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [lang, setLangState] = useState<CnLang>(() => (typeof localStorage !== 'undefined' && localStorage.getItem('cn_doc_lang') === 'en' ? 'en' : 'ar'));
  const setLang = (l: CnLang) => { setLangState(l); try { localStorage.setItem('cn_doc_lang', l); } catch { /* ignore */ } };
  const en = lang === 'en';
  const names: EnNames = useMemo(() => new Map(state.products.map(p => [p.id, { nameEn: p.nameEn, descEn: p.descEn }])), [state.products]);

  let title = '';
  let filename = 'document.pdf';
  let shareText = '';
  let doc: React.ReactNode = null;
  if (preview.kind === 'invoice') {
    const inv = state.invoices.find(i => i.id === preview.invoiceId);
    if (!inv) return null;
    const c = state.consignments.find(x => x.id === inv.consignmentId);
    title = `${INVOICE_LABELS[inv.type]} ${inv.number}`;
    filename = `${invoiceLabel(inv.type, lang)}_${inv.number}.pdf`.replace(/[\s/]+/g, '_');
    shareText = `${invoiceLabel(inv.type, lang)} ${inv.number} · ${customerLabel(inv.customerName, lang)} · ${inv.totalQty} ${en ? 'pcs' : 'قطعة'} · ${formatMoney(inv.totalAmount, lang)}`;
    doc = <InvoiceDocument invoice={inv} storeName={storeName} consignment={c} lang={lang} names={names} />;
  } else if (preview.kind === 'labels') {
    title = 'ملصقات الباركود';
    filename = en ? 'consignment_barcode_labels.pdf' : 'ملصقات_باركود_التصريف.pdf';
    shareText = title;
    doc = <LabelsDocument lang={lang} products={state.products.filter(p => preview.ids.includes(p.id)).sort((a, b) => productSortKey(a) - productSortKey(b))} />;
  } else {
    const reportFilter = preview.filter;
    const cs = filterConsignments(state.consignments, reportFilter).sort((a, b) => a.seq - b.seq);
    const wsR = filterWithdrawals(state.invoices, reportFilter).sort((a, b) => a.seq - b.seq);
    title = 'تقرير التصريف';
    filename = en ? `consignment_report_${today()}.pdf` : `تقرير_التصريف_${today()}.pdf`;
    shareText = en ? 'Consignment report' : title;
    doc = <ReportDocument title={en ? 'Consignment Report' : 'تقرير التصريف'} filterLabel={reportFilterLabel(reportFilter, lang)} totals={sectionTotals(cs)}
      rowsByConsignment={cs.map(c => ({ c, t: consignmentTotals(c) }))} rowsByProduct={productReport(cs)}
      withdrawals={wsR} withdrawByProduct={productWithdrawalReport(wsR)} lang={lang} names={names} />;
  }

  const pdf = async () => { if (!exportRef.current) throw new Error('no document'); return elementToPdfBlob(exportRef.current.firstElementChild as HTMLElement); };
  const act = async (k: string, fn: () => Promise<any>) => { if (busy) return; setBusy(k); try { await fn(); } catch (e) { console.error(e); } finally { setBusy(null); } };

  return (
    <Modal title={title} onClose={onClose} wide testId="cn-preview-modal"
      footer={
        <div className="space-y-2">
        <div className="flex items-center justify-center gap-1 text-xs font-bold" role="group" aria-label="لغة المستند">
          <span className="text-slate-500 ml-1">لغة المستند:</span>
          <button onClick={() => setLang('ar')} aria-pressed={!en} className={`px-3 py-1.5 rounded-lg cursor-pointer ${!en ? 'bg-hayat-navy text-white' : 'bg-slate-100 text-slate-700'}`} data-testid="cn-lang-ar">عربي</button>
          <button onClick={() => setLang('en')} aria-pressed={en} className={`px-3 py-1.5 rounded-lg cursor-pointer ${en ? 'bg-hayat-navy text-white' : 'bg-slate-100 text-slate-700'}`} data-testid="cn-lang-en">English</button>
        </div>
        <div className="grid grid-cols-3 gap-2">
          <button onClick={() => act('print', printMountedDocument)} className="inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-hayat-navy text-white font-bold text-xs sm:text-sm cursor-pointer" data-testid="cn-print"><Printer size={16} /> طباعة / PDF</button>
          <button onClick={() => act('pdf', async () => downloadBlob(await pdf(), filename))} className="inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-teal-700 text-white font-bold text-xs sm:text-sm cursor-pointer" data-testid="cn-download-pdf"><Download size={16} /> {busy === 'pdf' ? 'جارٍ...' : 'تحميل PDF'}</button>
          <button onClick={() => act('share', async () => shareOrDownloadPdf(await pdf(), filename, shareText))} className="inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-emerald-600 text-white font-bold text-xs sm:text-sm cursor-pointer" data-testid="cn-share"><Share2 size={16} /> {busy === 'share' ? 'جارٍ...' : 'مشاركة'}</button>
        </div>
        </div>
      }>
      <FitA4>{doc}</FitA4>
      <div ref={exportRef} aria-hidden="true" style={{ position: 'fixed', left: -10000, top: 0, pointerEvents: 'none' }}>{doc}</div>
      {createPortal(<div id="cn-print-root">{doc}</div>, document.body)}
    </Modal>
  );
}

function FitA4({ children }: { children: React.ReactNode }) {
  const outer = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  const [h, setH] = useState<number | undefined>(undefined);
  useEffect(() => {
    const update = () => {
      if (!outer.current || !inner.current) return;
      const s = Math.min(1, outer.current.clientWidth / 794);
      setScale(s);
      setH(inner.current.offsetHeight * s);
    };
    update();
    const ro = new ResizeObserver(update);
    if (outer.current) ro.observe(outer.current);
    if (inner.current) ro.observe(inner.current);
    return () => ro.disconnect();
  }, []);
  return (
    <div ref={outer} className="w-full overflow-hidden bg-slate-100 rounded-xl" style={{ height: h }} data-testid="cn-preview">
      <div ref={inner} style={{ width: 794, transform: `scale(${scale})`, transformOrigin: 'top right', marginRight: 0, boxShadow: '0 1px 6px rgba(0,0,0,.08)' }}>{children}</div>
    </div>
  );
}

function reportFilterLabel(f: ReportFilter, lang: CnLang = 'ar') {
  if (lang === 'en') {
    const p = [f.customer && f.customer !== ALL ? `Customer: ${customerLabel(f.customer, 'en')}` : 'All customers'];
    if (f.from) p.push(`from ${f.from}`);
    if (f.to) p.push(`to ${f.to}`);
    return p.join(' · ') + ` · issued ${today()}`;
  }
  const ltr = (d: string) => `\u2066${d}\u2069`; // keep dates left-to-right inside Arabic text
  const parts = [f.customer && f.customer !== ALL ? `العميل: ${f.customer}` : 'كل العملاء'];
  if (f.from) parts.push(`من ${ltr(f.from)}`);
  if (f.to) parts.push(`إلى ${ltr(f.to)}`);
  return parts.join(' · ') + ` · صدر في ${ltr(today())}`;
}

function ReportsTab({ consignments, withdrawals, onPrint }: { consignments: Consignment[]; withdrawals: CnInvoice[]; onPrint: (f: ReportFilter) => void }) {
  const [f, setF] = useState<ReportFilter>({ customer: ALL, from: '', to: '' });
  const customers = [...new Set([...consignments.map(c => c.customerName), ...withdrawals.map(w => w.customerName)])];
  const cs = filterConsignments(consignments, f).sort((a, b) => b.seq - a.seq);
  const ws = filterWithdrawals(withdrawals, f).sort((a, b) => b.seq - a.seq);
  const wTotals = withdrawalTotals(ws);
  const wByProduct = productWithdrawalReport(ws);
  const totals = sectionTotals(cs);
  const byProduct = productReport(cs);
  const th = 'py-2 px-2 text-center font-bold whitespace-nowrap';
  const td = 'py-1.5 px-2 text-center whitespace-nowrap';
  const totalCells = (t: CnTotals) => [t.delivered.qty, formatSar(t.delivered.amount), t.sold.qty, formatSar(t.sold.amount), t.returned.qty, formatSar(t.returned.amount), t.remaining.qty, formatSar(t.remaining.amount)];
  const heads = ['المسلَّم', 'قيمته', 'المباع', 'قيمته', 'المرجع', 'قيمته', 'المتبقي', 'قيمته'];
  return (
    <div className="space-y-4" data-testid="cn-reports">
      <div className="bg-white border border-hayat-border/60 rounded-2xl p-3 sm:p-4 shadow-hayat grid gap-3 sm:grid-cols-4 items-end">
        <Field label="العميل">
          <select value={f.customer} onChange={e => setF({ ...f, customer: e.target.value })} className="cn-input" data-testid="cn-report-customer">
            <option value={ALL}>الجميع</option>
            {customers.map(c => <option key={c} value={c}>{c}</option>)}
          </select>
        </Field>
        <Field label="من تاريخ"><input type="date" value={f.from} onChange={e => setF({ ...f, from: e.target.value })} className="cn-input" /></Field>
        <Field label="إلى تاريخ"><input type="date" value={f.to} onChange={e => setF({ ...f, to: e.target.value })} className="cn-input" /></Field>
        <button onClick={() => onPrint(f)} disabled={!cs.length && !ws.length} className="inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-teal-700 disabled:opacity-50 text-white font-bold text-sm cursor-pointer" data-testid="cn-report-print"><Printer size={16} /> طباعة / تصدير التقرير</button>
      </div>
      <TotalsCards totals={totals} standalone={wTotals} />
      {!cs.length ? <EmptyCard text="لا توجد تصريفات ضمن هذا الفلتر." /> : (
        <div className="grid gap-4 xl:grid-cols-2">
          <div className="bg-white border border-hayat-border/60 rounded-2xl p-3 shadow-hayat min-w-0">
            <h3 className="font-bold text-sm text-hayat-navy mb-2">حسب التصريف</h3>
            <div className="overflow-x-auto"><table className="w-full text-xs" data-testid="cn-report-by-consignment">
              <thead><tr className="bg-teal-700 text-white"><th className={th}>التصريف</th><th className={th}>العميل</th>{heads.map((h, i) => <th key={i} className={th}>{h}</th>)}</tr></thead>
              <tbody>
                {cs.map((c, i) => <tr key={c.id} className={i % 2 ? 'bg-purple-50/60' : ''}><td className={td} dir="ltr">{c.number}</td><td className={td}>{c.customerName}</td>{totalCells(consignmentTotals(c)).map((v, k) => <td key={k} className={td}>{v}</td>)}</tr>)}
                <tr className="bg-teal-700 text-white font-bold"><td className={td} colSpan={2}>الإجمالي الكلي</td>{totalCells(totals).map((v, k) => <td key={k} className={td}>{v}</td>)}</tr>
              </tbody>
            </table></div>
          </div>
          <div className="bg-white border border-hayat-border/60 rounded-2xl p-3 shadow-hayat min-w-0">
            <h3 className="font-bold text-sm text-hayat-navy mb-2">حسب المنتج</h3>
            <div className="overflow-x-auto"><table className="w-full text-xs" data-testid="cn-report-by-product">
              <thead><tr className="bg-teal-700 text-white"><th className={th}>المنتج</th><th className={th}>باركود</th>{heads.map((h, i) => <th key={i} className={th}>{h}</th>)}</tr></thead>
              <tbody>{byProduct.map((r, i) => <tr key={r.productId} className={i % 2 ? 'bg-purple-50/60' : ''}><td className={`${td} font-bold`}>{r.name}</td><td className={`${td} font-mono`} dir="ltr">{r.barcode}</td>{totalCells(r).map((v, k) => <td key={k} className={td}>{v}</td>)}</tr>)}</tbody>
            </table></div>
          </div>
        </div>
      )}
      {ws.length > 0 && (
        <div className="grid gap-4 xl:grid-cols-2">
          <div className="bg-white border border-amber-200 rounded-2xl p-3 shadow-hayat min-w-0">
            <h3 className="font-bold text-sm text-amber-800 mb-2">السحب / المرتجع المستقل (غير مرتبط بتصريف)</h3>
            <div className="overflow-x-auto"><table className="w-full text-xs" data-testid="cn-report-withdrawals">
              <thead><tr className="bg-amber-500 text-white"><th className={th}>رقم السحب</th><th className={th}>العميل</th><th className={th}>التاريخ</th><th className={th}>المسحوب</th><th className={th}>قيمته</th></tr></thead>
              <tbody>
                {ws.map((w, i) => <tr key={w.id} className={i % 2 ? 'bg-amber-50/60' : ''}><td className={td} dir="ltr">{w.number}</td><td className={td}>{w.customerName}</td><td className={td}>{w.date}</td><td className={td}>{w.totalQty}</td><td className={td}>{formatSar(w.totalAmount)}</td></tr>)}
                <tr className="bg-amber-500 text-white font-bold"><td className={td} colSpan={3}>إجمالي السحب المستقل</td><td className={td}>{wTotals.qty}</td><td className={td} data-testid="cn-report-withdraw-total">{formatSar(wTotals.amount)}</td></tr>
              </tbody>
            </table></div>
          </div>
          <div className="bg-white border border-amber-200 rounded-2xl p-3 shadow-hayat min-w-0">
            <h3 className="font-bold text-sm text-amber-800 mb-2">السحب المستقل حسب المنتج</h3>
            <div className="overflow-x-auto"><table className="w-full text-xs">
              <thead><tr className="bg-amber-500 text-white"><th className={th}>المنتج</th><th className={th}>باركود</th><th className={th}>المسحوب</th><th className={th}>قيمته</th></tr></thead>
              <tbody>{wByProduct.map((r, i) => <tr key={r.productId} className={i % 2 ? 'bg-amber-50/60' : ''}><td className={`${td} font-bold`}>{r.name}</td><td className={`${td} font-mono`} dir="ltr">{r.barcode}</td><td className={td}>{r.qty}</td><td className={td}>{formatSar(r.amount)}</td></tr>)}</tbody>
            </table></div>
          </div>
        </div>
      )}
    </div>
  );
}

function WithdrawalList({ withdrawals, onOpen, onDelete }: { withdrawals: CnInvoice[]; onOpen: (i: CnInvoice) => void; onDelete: (i: CnInvoice) => void }) {
  return (
    <div className="mt-4 bg-white border border-amber-200 rounded-2xl p-3 shadow-hayat" data-testid="cn-withdraw-list">
      <h4 className="font-bold text-sm text-amber-800 mb-2 flex items-center gap-1.5"><PackageMinus size={16} /> سحب / مرتجع مستقل</h4>
      <ul className="space-y-1.5">
        {withdrawals.map(w => (
          <li key={w.id} className="flex items-center justify-between gap-2 border border-amber-100 rounded-xl px-3 py-2">
            <div className="min-w-0">
              <div className="text-sm font-bold truncate">{w.customerName}</div>
              <div className="text-[11px] text-slate-500 font-semibold"><span dir="ltr">{w.number}</span> · {w.date} · {w.totalQty} قطعة · {formatSar(w.totalAmount)}</div>
            </div>
            <div className="flex gap-1 shrink-0">
              <button onClick={() => onOpen(w)} className="text-xs font-bold px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 cursor-pointer" data-testid="cn-view-withdraw">عرض</button>
              <button onClick={() => onDelete(w)} className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50 cursor-pointer" aria-label="حذف السحب"><Trash2 size={15} /></button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Standalone withdrawal: goods placed at a customer before the system existed, so no delivery invoice caps it. */
function WithdrawalModal({ products, customers, store, run, setToast, onClose, onSubmit }: {
  products: CnProduct[]; customers: string[]; store: ConsignmentStore; run: any; setToast: (s: string) => void;
  onClose: () => void; onSubmit: (i: WithdrawalInput) => Promise<any>;
}) {
  const [customerName, setCustomer] = useState(DEFAULT_CUSTOMER);
  const [date, setDate] = useState(today());
  const [notes, setNotes] = useState('');
  const [qty, setQty] = useState<Record<string, string>>({});
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [np, setNp] = useState<{ name: string; description: string; price: string } | null>(null);
  const picked = products.filter(p => Number(qty[p.id]) > 0);
  const allPicked = products.length > 0 && products.every(p => qty[p.id] !== undefined);
  const totalQty = picked.reduce((s, p) => s + Number(qty[p.id]), 0);
  const totalAmount = picked.reduce((s, p) => s + Number(qty[p.id]) * p.price, 0);
  const shown = products.filter(p => !q || p.name.includes(q) || p.barcode.includes(q));
  const bad = Object.values(qty).some(v => v !== '' && (!Number.isInteger(Number(v)) || Number(v) < 0));
  const toggle = (id: string) => setQty(prev => { const n = { ...prev }; if (n[id] !== undefined) delete n[id]; else n[id] = '1'; return n; });
  const toggleAll = () => setQty(allPicked ? {} : Object.fromEntries(products.map(p => [p.id, qty[p.id] ?? '1'])));

  const addNew = async () => {
    if (!np || busy) return;
    setBusy(true);
    await run(() => store.addProduct({ name: np.name, description: np.description, price: Number(np.price) }), (p: CnProduct) => {
      setQty(prev => ({ ...prev, [p.id]: '1' }));
      setNp(null);
      setToast(`أُضيف «${p.name}» بالباركود ${p.barcode}`);
    });
    setBusy(false);
  };
  const submit = async () => {
    if (busy) return;
    setBusy(true);
    await onSubmit({ customerName, date, notes, items: products.filter(p => qty[p.id] !== undefined).map(p => ({ productId: p.id, qty: Number(qty[p.id]) })) });
    setBusy(false);
  };

  return (
    <Modal title="سحب / مرتجع مستقل" onClose={onClose} wide testId="cn-withdraw-modal"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-sm font-bold text-slate-700">المسحوب: <span data-testid="cn-withdraw-total-qty">{totalQty}</span> قطعة · <span className="text-amber-700">{formatSar(totalAmount)}</span></div>
          <div className="flex gap-2">
            <button onClick={onClose} className="px-4 py-2.5 rounded-xl bg-slate-100 font-bold text-sm cursor-pointer">إلغاء</button>
            <button onClick={submit} disabled={busy || !picked.length || bad} className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 disabled:opacity-50 text-white font-bold text-sm cursor-pointer" data-testid="cn-withdraw-submit">إصدار فاتورة السحب</button>
          </div>
        </div>
      }>
      <p className="text-xs font-semibold text-slate-600 mb-3">لبضاعة كانت عند العميل من قبل ولم تُسجَّل في النظام: غير مرتبط بفاتورة تسليم ولا يُقيَّد بكمية مسلَّمة. اختر المنتجات أو أضف منتجاً جديداً، وسيأخذ باركوده التالي تلقائياً.</p>
      <div className="grid gap-3 sm:grid-cols-3 mb-3">
        <Field label="العميل">
          <input list="cn-w-customers" value={customerName} onChange={e => setCustomer(e.target.value)} className="cn-input" data-testid="cn-withdraw-customer" />
          <datalist id="cn-w-customers">{customers.map(c => <option key={c} value={c} />)}</datalist>
        </Field>
        <Field label="تاريخ السحب"><input type="date" value={date} onChange={e => setDate(e.target.value)} className="cn-input" /></Field>
        <Field label="ملاحظات"><input value={notes} onChange={e => setNotes(e.target.value)} className="cn-input" placeholder="اختياري" /></Field>
      </div>
      {np ? (
        <div className="border border-amber-300 bg-amber-50/50 rounded-xl p-3 mb-3 grid gap-2 sm:grid-cols-[1fr_1fr_110px_auto] items-end" data-testid="cn-withdraw-newproduct">
          <Field label="اسم المنتج الجديد"><input value={np.name} onChange={e => setNp({ ...np, name: e.target.value })} className="cn-input" data-testid="cn-wnp-name" /></Field>
          <Field label="الوصف"><input value={np.description} onChange={e => setNp({ ...np, description: e.target.value })} className="cn-input" placeholder="اختياري" data-testid="cn-wnp-desc" /></Field>
          <Field label="سعر البيع"><input type="number" inputMode="decimal" min="0" step="0.01" value={np.price} onChange={e => setNp({ ...np, price: e.target.value })} className="cn-input" data-testid="cn-wnp-price" /></Field>
          <div className="flex gap-2">
            <button onClick={addNew} disabled={busy || !np.name.trim() || np.price === ''} className="px-3 py-2.5 rounded-xl bg-teal-700 disabled:opacity-50 text-white font-bold text-xs cursor-pointer" data-testid="cn-wnp-add">إضافة + باركود</button>
            <button onClick={() => setNp(null)} className="px-3 py-2.5 rounded-xl bg-slate-100 font-bold text-xs cursor-pointer">إلغاء</button>
          </div>
        </div>
      ) : (
        <button onClick={() => setNp({ name: '', description: '', price: '' })} className="mb-3 inline-flex items-center gap-1.5 text-xs font-bold px-3 py-2 rounded-xl bg-teal-50 text-teal-800 cursor-pointer" data-testid="cn-withdraw-addproduct"><Plus size={15} /> منتج جديد غير موجود</button>
      )}
      {products.length > 0 && (
        <div className="flex flex-wrap items-center gap-3 mb-2">
          <label className="inline-flex items-center gap-2 text-sm font-bold cursor-pointer"><input type="checkbox" checked={allPicked} onChange={toggleAll} className="w-4 h-4 accent-amber-600" data-testid="cn-withdraw-all" /> الجميع</label>
          <div className="relative flex-1 min-w-[160px]"><Search size={15} className="absolute right-3 top-2.5 text-slate-400" /><input value={q} onChange={e => setQ(e.target.value)} placeholder="بحث بالاسم أو الباركود" className="cn-input !pr-9 !py-2" /></div>
        </div>
      )}
      <ul className="grid gap-2 md:grid-cols-2">
        {shown.map(p => {
          const on = qty[p.id] !== undefined;
          return (
            <li key={p.id} className={`flex items-center gap-2 border rounded-xl p-2.5 ${on ? 'border-amber-400 bg-amber-50/40' : 'border-hayat-border/60'}`} data-testid="cn-withdraw-row">
              <input type="checkbox" checked={on} onChange={() => toggle(p.id)} className="w-4 h-4 accent-amber-600 shrink-0" aria-label={`اختيار ${p.name}`} />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-bold truncate">{p.name}</div>
                <div className="text-[11px] text-slate-500"><span dir="ltr" className="font-mono">{p.barcode}</span> · {formatSar(p.price)}</div>
              </div>
              <input type="number" inputMode="numeric" min="1" step="1" value={qty[p.id] ?? ''} placeholder="العدد" disabled={!on}
                onChange={e => setQty({ ...qty, [p.id]: e.target.value })} className="cn-input !w-20 !py-1.5 text-center" aria-label={`عدد ${p.name}`} data-testid="cn-withdraw-qty" />
            </li>
          );
        })}
      </ul>
    </Modal>
  );
}
