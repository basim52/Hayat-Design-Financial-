/**
 * Consignment (تصريف) domain logic. Pure and storage-agnostic, shared by the
 * Firestore store, the local guest store, the UI and the tests.
 * Nothing here reads or writes the app's other sections (revenues, invoices, budgets...).
 */

/** 'withdraw' is a standalone withdrawal (سحب / مرتجع مستقل) not tied to any consignment. */
export type CnInvoiceType = 'delivery' | 'sold' | 'return' | 'withdraw';
export type CnMovementType = 'sold' | 'return';
export type CnCounterName = 'barcode' | 'consignment' | CnInvoiceType;

export const DEFAULT_CUSTOMER = 'مكتبة الحياة';

export const INVOICE_LABELS: Record<CnInvoiceType, string> = {
  delivery: 'فاتورة تسليم (تصريف)',
  sold: 'فاتورة مبيعات',
  return: 'فاتورة مرتجع',
  withdraw: 'فاتورة سحب / مرتجع مستقل',
};

export const NUMBER_PREFIX: Record<'consignment' | CnInvoiceType, string> = {
  consignment: 'CN',
  delivery: 'DLV',
  sold: 'SAL',
  return: 'RET',
  withdraw: 'WDR',
};

export interface CnProduct {
  id: string; // = barcode
  barcode: string;
  seq: number;
  name: string;
  description: string;
  price: number;
  /** Optional English name/description for the English print-out; Arabic is used when empty. */
  nameEn?: string;
  descEn?: string;
  /** Imported with an existing printed barcode (may not be a valid EAN-13; drawn as CODE128). */
  legacy?: boolean;
  importOrder?: number;
  userId: string;
  createdByEmail?: string;
  createdAt?: any;
  updatedAt?: any;
}

export interface CnLine {
  productId: string;
  barcode: string;
  name: string;
  description: string;
  nameEn?: string;
  descEn?: string;
  price: number;
  delivered: number;
  sold: number;
  returned: number;
}

export interface Consignment {
  id: string;
  seq: number;
  number: string;
  customerName: string;
  date: string; // YYYY-MM-DD
  notes: string;
  lines: CnLine[];
  lastInvoiceId: string;
  /** Bumped on every in-place invoice edit; the edited invoice carries the same value (rules tie the two writes). */
  editRev?: number;
  lastEditInvoiceId?: string;
  userId: string;
  createdByEmail?: string;
  createdAt?: any;
  updatedAt?: any;
}

export interface CnInvoiceLine {
  productId: string;
  barcode: string;
  name: string;
  description: string;
  nameEn?: string;
  descEn?: string;
  price: number;
  qty: number; // quantity this invoice is about
  delivered: number; // snapshot after this invoice
  sold: number;
  returned: number;
}

export interface CnInvoice {
  id: string;
  // For type 'withdraw' consignmentId and consignmentNumber are empty strings.
  type: CnInvoiceType;
  seq: number;
  number: string;
  consignmentId: string;
  consignmentNumber: string;
  customerName: string;
  date: string;
  notes: string;
  lines: CnInvoiceLine[];
  totalQty: number;
  totalAmount: number;
  editRev?: number;
  updatedBy?: string;
  /** Previous versions (newest last, at most EDIT_HISTORY_MAX). */
  editHistory?: CnInvoiceEdit[];
  userId: string;
  createdByEmail?: string;
  createdAt?: any;
}

export interface DeliveryInput {
  customerName: string;
  date: string;
  notes?: string;
  items: { productId: string; qty: number }[];
}

export interface MovementInput {
  date: string;
  notes?: string;
  qty: Record<string, number>; // productId -> quantity
}

export class CnValidationError extends Error {
  details: string[];
  constructor(message: string, details: string[] = []) {
    super(message);
    this.details = details;
    this.name = 'CnValidationError';
  }
}

export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** English name/description copied into invoice lines only when set (keeps old documents unchanged). */
export function enNames(p: { nameEn?: string; descEn?: string }): { nameEn?: string; descEn?: string } {
  const o: { nameEn?: string; descEn?: string } = {};
  if (p.nameEn && p.nameEn.trim()) o.nameEn = p.nameEn.trim();
  if (p.descEn && p.descEn.trim()) o.descEn = p.descEn.trim();
  return o;
}

/** Product list order: imported products first (in their original invoice order), then by barcode sequence. */
export const productSortKey = (p: Pick<CnProduct, 'seq' | 'legacy' | 'importOrder'>) => (p.legacy ? -1_000_000 + (p.importOrder ?? 0) : p.seq);

export function formatSar(n: number): string {
  return `${(Number.isFinite(n) ? n : 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ر.س`;
}

export function formatDocNumber(kind: 'consignment' | CnInvoiceType, seq: number): string {
  return `${NUMBER_PREFIX[kind]}-${String(seq).padStart(4, '0')}`;
}

export const remaining = (l: Pick<CnLine, 'delivered' | 'sold' | 'returned'>) => l.delivered - l.sold - l.returned;

export function validateProductInput(p: { name: string; description?: string; price: number }): string[] {
  const errs: string[] = [];
  if (!p.name || !p.name.trim()) errs.push('اسم المنتج مطلوب');
  if (p.name && p.name.length > 120) errs.push('اسم المنتج طويل جداً');
  if (!Number.isFinite(p.price) || p.price < 0) errs.push('سعر البيع غير صحيح');
  return errs;
}

/** Builds the lines of a new consignment from the current products. */
export function buildDeliveryLines(products: CnProduct[], input: DeliveryInput): CnLine[] {
  const errs: string[] = [];
  if (!input.customerName || !input.customerName.trim()) errs.push('اسم العميل مطلوب');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date || '')) errs.push('التاريخ غير صحيح');
  const seen = new Set<string>();
  const lines: CnLine[] = [];
  for (const it of input.items) {
    if (!it.qty) continue;
    const p = products.find(x => x.id === it.productId);
    if (!p) { errs.push('منتج غير موجود'); continue; }
    if (seen.has(p.id)) { errs.push(`المنتج مكرر: ${p.name}`); continue; }
    if (!Number.isInteger(it.qty) || it.qty < 0) { errs.push(`كمية غير صحيحة: ${p.name}`); continue; }
    seen.add(p.id);
    lines.push({ productId: p.id, barcode: p.barcode, name: p.name, description: p.description || '', ...enNames(p), price: round2(p.price), delivered: it.qty, sold: 0, returned: 0 });
  }
  if (!lines.length && !errs.length) errs.push('اختر منتجاً واحداً على الأقل وحدد العدد');
  if (errs.length) throw new CnValidationError(errs[0], errs);
  return lines;
}

/** Checks a sold/return movement: whole non-negative numbers and sold + returned never above delivered. */
export function validateMovement(lines: CnLine[], qty: Record<string, number>): string[] {
  const errs: string[] = [];
  let any = false;
  for (const [productId, q] of Object.entries(qty)) {
    if (!q) continue;
    const line = lines.find(l => l.productId === productId);
    if (!line) { errs.push('منتج غير موجود في هذا التصريف'); continue; }
    if (!Number.isInteger(q) || q < 0) { errs.push(`كمية غير صحيحة: ${line.name}`); continue; }
    const rem = remaining(line);
    if (q > rem) errs.push(`${line.name}: المتبقي ${rem} فقط`);
    any = true;
  }
  if (!any && !errs.length) errs.push('أدخل كمية لمنتج واحد على الأقل');
  return errs;
}

export function applyMovement(lines: CnLine[], type: CnMovementType, qty: Record<string, number>): CnLine[] {
  const errs = validateMovement(lines, qty);
  if (errs.length) throw new CnValidationError(errs[0], errs);
  return lines.map(l => {
    const q = qty[l.productId] || 0;
    if (!q) return { ...l };
    return type === 'sold' ? { ...l, sold: l.sold + q } : { ...l, returned: l.returned + q };
  });
}

export function buildInvoiceLines(linesAfter: CnLine[], type: CnInvoiceType, qty?: Record<string, number>): CnInvoiceLine[] {
  return linesAfter
    .map(l => ({
      productId: l.productId, barcode: l.barcode, name: l.name, description: l.description, ...enNames(l), price: l.price,
      qty: type === 'delivery' ? l.delivered : qty?.[l.productId] || 0,
      delivered: l.delivered, sold: l.sold, returned: l.returned,
    }))
    .filter(l => l.qty > 0);
}

export function invoiceTotals(lines: CnInvoiceLine[]) {
  return {
    totalQty: lines.reduce((s, l) => s + l.qty, 0),
    totalAmount: round2(lines.reduce((s, l) => s + l.qty * l.price, 0)),
  };
}

export interface QtyAmount { qty: number; amount: number }
export interface CnTotals { delivered: QtyAmount; sold: QtyAmount; returned: QtyAmount; remaining: QtyAmount }

const emptyTotals = (): CnTotals => ({ delivered: { qty: 0, amount: 0 }, sold: { qty: 0, amount: 0 }, returned: { qty: 0, amount: 0 }, remaining: { qty: 0, amount: 0 } });

function addLine(t: CnTotals, l: CnLine) {
  const rem = remaining(l);
  t.delivered.qty += l.delivered; t.delivered.amount += l.delivered * l.price;
  t.sold.qty += l.sold; t.sold.amount += l.sold * l.price;
  t.returned.qty += l.returned; t.returned.amount += l.returned * l.price;
  t.remaining.qty += rem; t.remaining.amount += rem * l.price;
}

function roundTotals(t: CnTotals): CnTotals {
  for (const k of ['delivered', 'sold', 'returned', 'remaining'] as const) t[k].amount = round2(t[k].amount);
  return t;
}

export function consignmentTotals(c: Pick<Consignment, 'lines'>): CnTotals {
  const t = emptyTotals();
  c.lines.forEach(l => addLine(t, l));
  return roundTotals(t);
}

export function sectionTotals(cs: Pick<Consignment, 'lines'>[]): CnTotals {
  const t = emptyTotals();
  cs.forEach(c => c.lines.forEach(l => addLine(t, l)));
  return roundTotals(t);
}

export type CnStatus = 'open' | 'closed';
export const consignmentStatus = (c: Pick<Consignment, 'lines'>): CnStatus => (consignmentTotals(c).remaining.qty === 0 ? 'closed' : 'open');

export interface ProductReportRow extends CnTotals { productId: string; barcode: string; name: string; description: string; consignments: number }

export function productReport(cs: Consignment[]): ProductReportRow[] {
  const map = new Map<string, ProductReportRow>();
  for (const c of cs) {
    for (const l of c.lines) {
      let row = map.get(l.productId);
      if (!row) {
        row = { productId: l.productId, barcode: l.barcode, name: l.name, description: l.description, consignments: 0, ...emptyTotals() };
        map.set(l.productId, row);
      }
      row.consignments += 1;
      addLine(row, l);
    }
  }
  return [...map.values()].map(r => roundTotals(r) as ProductReportRow).sort((a, b) => b.sold.amount - a.sold.amount || a.barcode.localeCompare(b.barcode));
}

export function filterConsignments(cs: Consignment[], f: { customer?: string; from?: string; to?: string }) {
  return cs.filter(c =>
    (!f.customer || f.customer === '__all__' || c.customerName === f.customer) &&
    (!f.from || c.date >= f.from) &&
    (!f.to || c.date <= f.to));
}

/* ---------------- standalone withdrawals (سحب / مرتجع مستقل) ---------------- */

export interface WithdrawalInput {
  customerName: string;
  date: string;
  notes?: string;
  items: { productId: string; qty: number }[];
}

/**
 * Lines of a standalone withdrawal: goods taken back from a customer that were placed there before
 * the system was used, so no delivery invoice caps the quantity.
 */
export function buildWithdrawalLines(products: CnProduct[], input: WithdrawalInput): CnInvoiceLine[] {
  const errs: string[] = [];
  if (!input.customerName || !input.customerName.trim()) errs.push('اسم العميل مطلوب');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date || '')) errs.push('التاريخ غير صحيح');
  const seen = new Set<string>();
  const lines: CnInvoiceLine[] = [];
  for (const it of input.items) {
    if (!it.qty) continue;
    const p = products.find(x => x.id === it.productId);
    if (!p) { errs.push('منتج غير موجود'); continue; }
    if (seen.has(p.id)) { errs.push(`المنتج مكرر: ${p.name}`); continue; }
    if (!Number.isInteger(it.qty) || it.qty < 0) { errs.push(`كمية غير صحيحة: ${p.name}`); continue; }
    seen.add(p.id);
    lines.push({ productId: p.id, barcode: p.barcode, name: p.name, description: p.description || '', ...enNames(p), price: round2(p.price), qty: it.qty, delivered: 0, sold: 0, returned: 0 });
  }
  if (!lines.length && !errs.length) errs.push('اختر منتجاً واحداً على الأقل وحدد العدد');
  if (errs.length) throw new CnValidationError(errs[0], errs);
  return lines;
}

export const isStandaloneWithdrawal = (i: Pick<CnInvoice, 'type'>) => i.type === 'withdraw';

export function filterWithdrawals(invoices: CnInvoice[], f: { customer?: string; from?: string; to?: string }) {
  return invoices.filter(i => isStandaloneWithdrawal(i) &&
    (!f.customer || f.customer === '__all__' || i.customerName === f.customer) &&
    (!f.from || i.date >= f.from) && (!f.to || i.date <= f.to));
}

export function withdrawalTotals(ws: CnInvoice[]): QtyAmount {
  return { qty: ws.reduce((s, w) => s + w.totalQty, 0), amount: round2(ws.reduce((s, w) => s + w.totalAmount, 0)) };
}

export interface ProductWithdrawRow { productId: string; barcode: string; name: string; qty: number; amount: number; documents: number }

export function productWithdrawalReport(ws: CnInvoice[]): ProductWithdrawRow[] {
  const map = new Map<string, ProductWithdrawRow>();
  for (const w of ws) for (const l of w.lines) {
    let r = map.get(l.productId);
    if (!r) { r = { productId: l.productId, barcode: l.barcode, name: l.name, qty: 0, amount: 0, documents: 0 }; map.set(l.productId, r); }
    r.qty += l.qty; r.amount += l.qty * l.price; r.documents += 1;
  }
  return [...map.values()].map(r => ({ ...r, amount: round2(r.amount) })).sort((a, b) => b.amount - a.amount || a.barcode.localeCompare(b.barcode));
}

/* ------------------------------ editing an existing invoice in place ------------------------------ */

export const EDIT_HISTORY_MAX = 10;
export interface CnInvoiceEdit { at: string; by: string; date: string; notes: string; lines: CnInvoiceLine[]; totalQty: number; totalAmount: number }
export interface InvoiceEditInput { date: string; notes?: string; items: { productId: string; qty: number; price: number }[] }
export const isEditableInvoice = (inv: Pick<CnInvoice, 'type'>) => inv.type === 'delivery' || inv.type === 'sold';

/**
 * New consignment lines + invoice lines after editing a delivery or sold invoice (same number).
 * Delivery: sets delivered qty and price per product, can add products or remove unsold ones.
 * Sold: changes how many of each delivered product this invoice sold (and its price).
 * Price is one per product per consignment, so a price edit updates the consignment line too.
 * Always keeps sold + returned <= delivered for every product.
 */
export function applyInvoiceEdit(c: Consignment, inv: CnInvoice, products: CnProduct[], input: InvoiceEditInput): { lines: CnLine[]; invoiceLines: CnInvoiceLine[] } {
  if (!isEditableInvoice(inv)) throw new CnValidationError('هذا النوع من الفواتير لا يُعدَّل');
  if (inv.consignmentId !== c.id) throw new CnValidationError('الفاتورة لا تخص هذا التصريف');
  const errs: string[] = [];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date || '')) errs.push('التاريخ غير صحيح');
  const seen = new Set<string>();
  const items = new Map<string, { qty: number; price: number }>();
  for (const it of input.items) {
    const nm = c.lines.find(l => l.productId === it.productId)?.name || products.find(p => p.id === it.productId)?.name || 'منتج';
    if (seen.has(it.productId)) { errs.push(`المنتج مكرر: ${nm}`); continue; }
    seen.add(it.productId);
    if (!Number.isInteger(it.qty) || it.qty < 0) { errs.push(`كمية غير صحيحة: ${nm}`); continue; }
    if (!Number.isFinite(it.price) || it.price < 0) { errs.push(`سعر غير صحيح: ${nm}`); continue; }
    if (it.qty > 0) items.set(it.productId, { qty: it.qty, price: round2(it.price) });
  }
  if (!items.size) errs.push('الفاتورة تحتاج منتجاً واحداً على الأقل بكمية');
  if (errs.length) throw new CnValidationError(errs[0], errs);

  let lines: CnLine[];
  if (inv.type === 'delivery') {
    lines = [];
    for (const l of c.lines) {
      const it = items.get(l.productId);
      const used = l.sold + l.returned;
      if (!it) { if (used > 0) errs.push(`${l.name}: لا يمكن حذفه، مباع/مرجع منه ${used}`); continue; }
      if (it.qty < used) errs.push(`${l.name}: الكمية المسلَّمة لا تقل عن المباع + المرجع (${used})`);
      lines.push({ ...l, delivered: it.qty, price: it.price });
    }
    for (const [pid, it] of items) {
      if (c.lines.some(l => l.productId === pid)) continue;
      const p = products.find(x => x.id === pid);
      if (!p) { errs.push('منتج غير موجود'); continue; }
      lines.push({ productId: p.id, barcode: p.barcode, name: p.name, description: p.description || '', ...enNames(p), price: it.price, delivered: it.qty, sold: 0, returned: 0 });
    }
  } else {
    const before = new Map(inv.lines.map(l => [l.productId, l.qty]));
    for (const pid of items.keys()) if (!c.lines.some(l => l.productId === pid)) errs.push('المنتج غير موجود في هذا التصريف');
    lines = c.lines.map(l => {
      const it = items.get(l.productId);
      const sold = l.sold - (before.get(l.productId) || 0) + (it?.qty || 0);
      const free = l.delivered - (l.sold - (before.get(l.productId) || 0)) - l.returned;
      if (sold + l.returned > l.delivered) errs.push(`${l.name}: المتاح للبيع ${free} فقط`);
      return { ...l, sold, price: it ? it.price : l.price };
    });
  }
  if (errs.length) throw new CnValidationError(errs[0], errs);
  const qty: Record<string, number> = {};
  for (const [pid, it] of items) qty[pid] = it.qty;
  return { lines, invoiceLines: buildInvoiceLines(lines, inv.type, qty) };
}

export function historyEntry(inv: CnInvoice, by: string, at: string): CnInvoiceEdit {
  return { at, by, date: inv.date, notes: inv.notes || '', lines: inv.lines, totalQty: inv.totalQty, totalAmount: inv.totalAmount };
}
