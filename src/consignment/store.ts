/**
 * Storage for the consignment section. Two implementations with the same contract:
 *  - Firestore (signed-in family accounts): own collections consignmentProducts, consignments,
 *    consignmentInvoices and consignmentCounters. Every number (barcode, consignment and invoice
 *    numbers) comes from a counter bumped inside the same transaction that writes the record.
 *  - Local (guest demo mode): own localStorage keys prefixed with local_consignment_.
 * Neither touches the app's other collections or local keys.
 */
import {
  collection, doc, onSnapshot, runTransaction, serverTimestamp, writeBatch, query, where, getDocs, updateDoc,
  type Firestore, type DocumentReference, type Transaction,
} from 'firebase/firestore';
import { barcodeBody, barcodeForSeq, nextFreeSeq } from './barcode.ts';
import {
  applyMovement, buildDeliveryLines, buildWithdrawalLines, buildInvoiceLines, CnValidationError, formatDocNumber, invoiceTotals, round2, validateProductInput,
  type CnCounterName, type CnInvoice, type CnMovementType, type CnProduct, type Consignment, type DeliveryInput, type MovementInput, type WithdrawalInput,
  applyInvoiceEdit, historyEntry, EDIT_HISTORY_MAX, type InvoiceEditInput,
} from './logic.ts';

export const CN_COLLECTIONS = {
  products: 'consignmentProducts',
  consignments: 'consignments',
  invoices: 'consignmentInvoices',
  counters: 'consignmentCounters',
} as const;

export const CN_LOCAL_KEYS = {
  products: 'local_consignment_products',
  consignments: 'local_consignment_consignments',
  invoices: 'local_consignment_invoices',
  counters: 'local_consignment_counters',
} as const;

export interface CnState { products: CnProduct[]; consignments: Consignment[]; invoices: CnInvoice[]; ready: boolean; error?: string }
export interface CnUser { uid: string; email?: string | null }
export interface ProductInput { name: string; description?: string; price: number; nameEn?: string; descEn?: string }

export interface ConsignmentStore {
  subscribe(cb: (s: CnState) => void): () => void;
  addProduct(input: ProductInput): Promise<CnProduct>;
  updateProduct(id: string, input: ProductInput): Promise<void>;
  deleteProduct(id: string): Promise<void>;
  createConsignment(input: DeliveryInput): Promise<{ consignment: Consignment; invoice: CnInvoice }>;
  recordMovement(consignmentId: string, type: CnMovementType, input: MovementInput): Promise<CnInvoice>;
  deleteConsignment(id: string): Promise<void>;
  /** Standalone withdrawal (سحب / مرتجع مستقل), not tied to a consignment and not capped by a delivery. */
  createWithdrawal(input: WithdrawalInput): Promise<CnInvoice>;
  /** Edits an existing delivery or sold invoice in place (same number) and its consignment, atomically. */
  editInvoice(invoiceId: string, input: InvoiceEditInput): Promise<CnInvoice>;
  deleteWithdrawal(id: string): Promise<void>;
}

function cleanProduct(input: ProductInput) {
  const errs = validateProductInput({ name: input.name, price: input.price });
  if (errs.length) throw new CnValidationError(errs[0], errs);
  return {
    name: input.name.trim(), description: (input.description || '').trim(), price: round2(input.price),
    nameEn: (input.nameEn || '').trim().slice(0, 120), descEn: (input.descEn || '').trim().slice(0, 200),
  };
}

function isUsed(consignments: Consignment[], productId: string, invoices: CnInvoice[] = []) {
  return consignments.some(c => c.lines.some(l => l.productId === productId)) || invoices.some(i => i.lines.some(l => l.productId === productId));
}

/* ------------------------------ Firestore ------------------------------ */

/**
 * Runs a transaction and retries when another device committed first. The emulator (and possibly
 * production) reports a lost race on a counter as permission-denied, because the stale write no
 * longer equals last + 1. Real validation errors are never retried.
 */
async function runWithRetry<T>(db: Firestore, fn: (tx: Transaction) => Promise<T>, attempts = 6): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await runTransaction(db, fn);
    } catch (err: any) {
      const retryable = ['permission-denied', 'aborted', 'failed-precondition'].includes(err?.code);
      if (!retryable || i >= attempts) throw err;
      await new Promise(r => setTimeout(r, 60 * i + Math.random() * 120));
    }
  }
}

export function createFirestoreStore(db: Firestore, user: CnUser): ConsignmentStore {
  const col = (name: string) => collection(db, name);
  const counterRef = (name: CnCounterName) => doc(db, CN_COLLECTIONS.counters, name);
  const owner = () => ({ userId: user.uid, createdByEmail: user.email || '' });
  let lastState: CnState = { products: [], consignments: [], invoices: [], ready: false };

  async function nextSeq(tx: Transaction, name: CnCounterName): Promise<{ ref: DocumentReference; seq: number; exists: boolean }> {
    const ref = counterRef(name);
    const snap = await tx.get(ref);
    const last = snap.exists() ? Number(snap.data().last) || 0 : 0;
    return { ref, seq: last + 1, exists: snap.exists() };
  }
  const bump = (tx: Transaction, c: { ref: DocumentReference; seq: number }) =>
    tx.set(c.ref, { last: c.seq, updatedAt: serverTimestamp() });

  return {
    subscribe(cb) {
      const state: CnState = { products: [], consignments: [], invoices: [], ready: false };
      const loaded = { products: false, consignments: false, invoices: false };
      const emit = () => { state.ready = loaded.products && loaded.consignments && loaded.invoices; lastState = { ...state }; cb(lastState); };
      const onErr = (err: any) => { state.error = err?.code === 'permission-denied' ? 'permission-denied' : String(err?.message || err); state.ready = true; lastState = { ...state }; cb(lastState); };
      const unsubs = [
        onSnapshot(col(CN_COLLECTIONS.products), s => { state.products = s.docs.map(d => ({ ...(d.data() as any), id: d.id })); loaded.products = true; emit(); }, onErr),
        onSnapshot(col(CN_COLLECTIONS.consignments), s => { state.consignments = s.docs.map(d => ({ ...(d.data() as any), id: d.id })); loaded.consignments = true; emit(); }, onErr),
        onSnapshot(col(CN_COLLECTIONS.invoices), s => { state.invoices = s.docs.map(d => ({ ...(d.data() as any), id: d.id })); loaded.invoices = true; emit(); }, onErr),
      ];
      return () => unsubs.forEach(u => u());
    },

    async addProduct(input) {
      const clean = cleanProduct(input);
      // Imported (legacy) barcodes are kept as printed; an auto barcode must never share their 12-digit body.
      const taken = new Set((await getDocs(col(CN_COLLECTIONS.products))).docs.map(d => barcodeBody(d.id)));
      for (let guard = 0; guard < 200; guard++) {
        const made = await runWithRetry(db, async tx => {
          const c = await nextSeq(tx, 'barcode');
          const barcode = barcodeForSeq(c.seq);
          if (taken.has(barcodeBody(barcode))) { bump(tx, c); return null; } // skip this number for good
          const ref = doc(db, CN_COLLECTIONS.products, barcode);
          // A stale counter read means someone else just took this number: retry with a fresh read.
          if ((await tx.get(ref)).exists()) throw Object.assign(new Error('barcode already used'), { code: 'aborted' });
          const data = { ...clean, barcode, seq: c.seq, ...owner(), createdAt: serverTimestamp() };
          bump(tx, c);
          tx.set(ref, data);
          return { ...data, id: barcode } as CnProduct;
        });
        if (made) return made;
      }
      throw new Error('no free barcode');
    },

    async updateProduct(id, input) {
      const clean = cleanProduct(input);
      await updateDoc(doc(db, CN_COLLECTIONS.products, id), { ...clean, updatedAt: serverTimestamp() });
    },

    async deleteProduct(id) {
      // Barcodes are never reused: the counter only moves forward, deleting a product leaves a gap.
      const [snap, ws] = await Promise.all([getDocs(col(CN_COLLECTIONS.consignments)), getDocs(query(col(CN_COLLECTIONS.invoices), where('type', '==', 'withdraw')))]);
      if (isUsed(snap.docs.map(d => d.data() as Consignment), id, ws.docs.map(d => d.data() as CnInvoice))) throw new CnValidationError('لا يمكن حذف منتج مستخدم في تصريف');
      const batch = writeBatch(db);
      batch.delete(doc(db, CN_COLLECTIONS.products, id));
      await batch.commit();
    },

    async createConsignment(input) {
      return runWithRetry(db, async tx => {
        const ids = [...new Set(input.items.filter(i => i.qty).map(i => i.productId))];
        const products: CnProduct[] = [];
        for (const id of ids) {
          const s = await tx.get(doc(db, CN_COLLECTIONS.products, id));
          if (s.exists()) products.push({ ...(s.data() as any), id: s.id });
        }
        const lines = buildDeliveryLines(products, input);
        const cc = await nextSeq(tx, 'consignment');
        const ic = await nextSeq(tx, 'delivery');
        const cRef = doc(col(CN_COLLECTIONS.consignments));
        const iRef = doc(col(CN_COLLECTIONS.invoices));
        const consignment: Omit<Consignment, 'id'> = {
          seq: cc.seq, number: formatDocNumber('consignment', cc.seq), customerName: input.customerName.trim(), date: input.date,
          notes: (input.notes || '').trim(), lines, lastInvoiceId: iRef.id, ...owner(), createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
        };
        const invLines = buildInvoiceLines(lines, 'delivery');
        const invoice: Omit<CnInvoice, 'id'> = {
          type: 'delivery', seq: ic.seq, number: formatDocNumber('delivery', ic.seq), consignmentId: cRef.id, consignmentNumber: consignment.number,
          customerName: consignment.customerName, date: input.date, notes: consignment.notes, lines: invLines, ...invoiceTotals(invLines), ...owner(), createdAt: serverTimestamp(),
        };
        bump(tx, cc); bump(tx, ic);
        tx.set(cRef, consignment);
        tx.set(iRef, invoice);
        return { consignment: { ...consignment, id: cRef.id }, invoice: { ...invoice, id: iRef.id } };
      });
    },

    async recordMovement(consignmentId, type, input) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date || '')) throw new CnValidationError('التاريخ غير صحيح');
      return runWithRetry(db, async tx => {
        const cRef = doc(db, CN_COLLECTIONS.consignments, consignmentId);
        const snap = await tx.get(cRef);
        if (!snap.exists()) throw new CnValidationError('التصريف غير موجود');
        const c = { ...(snap.data() as any), id: snap.id } as Consignment;
        const after = applyMovement(c.lines, type, input.qty); // validates against the latest server copy
        const ic = await nextSeq(tx, type);
        const iRef = doc(col(CN_COLLECTIONS.invoices));
        const invLines = buildInvoiceLines(after, type, input.qty);
        const invoice: Omit<CnInvoice, 'id'> = {
          type, seq: ic.seq, number: formatDocNumber(type, ic.seq), consignmentId, consignmentNumber: c.number, customerName: c.customerName,
          date: input.date, notes: (input.notes || '').trim(), lines: invLines, ...invoiceTotals(invLines), ...owner(), createdAt: serverTimestamp(),
        };
        bump(tx, ic);
        tx.update(cRef, { lines: after, lastInvoiceId: iRef.id, updatedAt: serverTimestamp() });
        tx.set(iRef, invoice);
        return { ...invoice, id: iRef.id };
      });
    },

    async editInvoice(invoiceId, input) {
      return runWithRetry(db, async tx => {
        const iRef = doc(db, CN_COLLECTIONS.invoices, invoiceId);
        const iSnap = await tx.get(iRef);
        if (!iSnap.exists()) throw new CnValidationError('الفاتورة غير موجودة');
        const inv = { ...(iSnap.data() as any), id: iSnap.id } as CnInvoice;
        const cRef = doc(db, CN_COLLECTIONS.consignments, inv.consignmentId || '-');
        const cSnap = await tx.get(cRef);
        if (!cSnap.exists()) throw new CnValidationError('التصريف غير موجود');
        const c = { ...(cSnap.data() as any), id: cSnap.id } as Consignment;
        const added = input.items.filter(it => it.qty > 0 && !c.lines.some(l => l.productId === it.productId)).map(it => it.productId);
        const products: CnProduct[] = [];
        for (const pid of inv.type === 'delivery' ? added : []) {
          const ps = await tx.get(doc(db, CN_COLLECTIONS.products, pid));
          if (ps.exists()) products.push({ ...(ps.data() as any), id: ps.id });
        }
        const { lines, invoiceLines } = applyInvoiceEdit(c, inv, products, input); // validated against the server copy
        const editRev = (c.editRev || 0) + 1;
        const by = user.email || user.uid;
        const patch = {
          lines: invoiceLines, ...invoiceTotals(invoiceLines), date: input.date, notes: (input.notes || '').trim(),
          editRev, updatedBy: by,
          editHistory: [...(inv.editHistory || []), historyEntry(inv, by, new Date().toISOString())].slice(-EDIT_HISTORY_MAX),
        };
        tx.update(cRef, { lines, editRev, lastEditInvoiceId: inv.id, updatedBy: by, updatedAt: serverTimestamp(), ...(inv.type === 'delivery' ? { date: input.date } : {}) });
        tx.update(iRef, { ...patch, updatedAt: serverTimestamp() });
        return { ...inv, ...patch } as CnInvoice;
      });
    },

    async createWithdrawal(input) {
      return runWithRetry(db, async tx => {
        const ids = [...new Set(input.items.filter(i => i.qty).map(i => i.productId))];
        const products: CnProduct[] = [];
        for (const id of ids) {
          const s = await tx.get(doc(db, CN_COLLECTIONS.products, id));
          if (s.exists()) products.push({ ...(s.data() as any), id: s.id });
        }
        const lines = buildWithdrawalLines(products, input);
        const ic = await nextSeq(tx, 'withdraw');
        const iRef = doc(col(CN_COLLECTIONS.invoices));
        const invoice: Omit<CnInvoice, 'id'> = {
          type: 'withdraw', seq: ic.seq, number: formatDocNumber('withdraw', ic.seq), consignmentId: '', consignmentNumber: '',
          customerName: input.customerName.trim(), date: input.date, notes: (input.notes || '').trim(), lines, ...invoiceTotals(lines), ...owner(), createdAt: serverTimestamp(),
        };
        bump(tx, ic);
        tx.set(iRef, invoice);
        return { ...invoice, id: iRef.id };
      });
    },

    async deleteWithdrawal(id) {
      const batch = writeBatch(db);
      batch.delete(doc(db, CN_COLLECTIONS.invoices, id));
      await batch.commit();
    },

    async deleteConsignment(id) {
      const invs = await getDocs(query(col(CN_COLLECTIONS.invoices), where('consignmentId', '==', id)));
      const batch = writeBatch(db);
      batch.delete(doc(db, CN_COLLECTIONS.consignments, id));
      invs.docs.forEach(d => batch.delete(d.ref));
      await batch.commit();
    },
  };
}

/* ------------------------------ Local (guest) ------------------------------ */

export const CN_LOCAL_EVENT = 'consignmentLocalChanged';

export function createLocalStore(user: CnUser, storage: Storage = localStorage): ConsignmentStore {
  const read = <T,>(k: string, d: T): T => { try { const v = storage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } };
  const snapshot = () => ({
    products: read<CnProduct[]>(CN_LOCAL_KEYS.products, []),
    consignments: read<Consignment[]>(CN_LOCAL_KEYS.consignments, []),
    invoices: read<CnInvoice[]>(CN_LOCAL_KEYS.invoices, []),
    counters: read<Record<string, number>>(CN_LOCAL_KEYS.counters, {}),
  });
  const save = (s: ReturnType<typeof snapshot>) => {
    storage.setItem(CN_LOCAL_KEYS.products, JSON.stringify(s.products));
    storage.setItem(CN_LOCAL_KEYS.consignments, JSON.stringify(s.consignments));
    storage.setItem(CN_LOCAL_KEYS.invoices, JSON.stringify(s.invoices));
    storage.setItem(CN_LOCAL_KEYS.counters, JSON.stringify(s.counters));
    if (typeof window !== 'undefined') window.dispatchEvent(new Event(CN_LOCAL_EVENT));
  };
  const now = () => ({ seconds: Math.floor(Date.now() / 1000), nanoseconds: 0 });
  const owner = () => ({ userId: user.uid, createdByEmail: user.email || '' });
  const next = (s: ReturnType<typeof snapshot>, name: CnCounterName) => (s.counters[name] = (s.counters[name] || 0) + 1);
  const id = (p: string) => `${p}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

  return {
    subscribe(cb) {
      const emit = () => { const s = snapshot(); cb({ products: s.products, consignments: s.consignments, invoices: s.invoices, ready: true }); };
      emit();
      if (typeof window === 'undefined') return () => {};
      window.addEventListener(CN_LOCAL_EVENT, emit);
      return () => window.removeEventListener(CN_LOCAL_EVENT, emit);
    },
    async addProduct(input) {
      const clean = cleanProduct(input);
      const s = snapshot();
      const seq = nextFreeSeq((s.counters.barcode || 0) + 1, s.products.map(p => p.barcode));
      s.counters.barcode = seq;
      const barcode = barcodeForSeq(seq);
      if (s.products.some(p => p.barcode === barcode)) throw new Error('barcode already used');
      const p: CnProduct = { ...clean, id: barcode, barcode, seq, ...owner(), createdAt: now() };
      s.products.push(p);
      save(s);
      return p;
    },
    async updateProduct(pid, input) {
      const clean = cleanProduct(input);
      const s = snapshot();
      const p = s.products.find(x => x.id === pid);
      if (!p) throw new CnValidationError('المنتج غير موجود');
      Object.assign(p, clean, { updatedAt: now() });
      save(s);
    },
    async deleteProduct(pid) {
      const s = snapshot();
      if (isUsed(s.consignments, pid, s.invoices)) throw new CnValidationError('لا يمكن حذف منتج مستخدم في تصريف');
      s.products = s.products.filter(p => p.id !== pid);
      save(s);
    },
    async createConsignment(input) {
      const s = snapshot();
      const lines = buildDeliveryLines(s.products, input);
      const cseq = next(s, 'consignment');
      const iseq = next(s, 'delivery');
      const cid = id('cn');
      const iid = id('inv');
      const consignment: Consignment = {
        id: cid, seq: cseq, number: formatDocNumber('consignment', cseq), customerName: input.customerName.trim(), date: input.date,
        notes: (input.notes || '').trim(), lines, lastInvoiceId: iid, ...owner(), createdAt: now(), updatedAt: now(),
      };
      const invLines = buildInvoiceLines(lines, 'delivery');
      const invoice: CnInvoice = {
        id: iid, type: 'delivery', seq: iseq, number: formatDocNumber('delivery', iseq), consignmentId: cid, consignmentNumber: consignment.number,
        customerName: consignment.customerName, date: input.date, notes: consignment.notes, lines: invLines, ...invoiceTotals(invLines), ...owner(), createdAt: now(),
      };
      s.consignments.push(consignment);
      s.invoices.push(invoice);
      save(s);
      return { consignment, invoice };
    },
    async recordMovement(cid, type, input) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date || '')) throw new CnValidationError('التاريخ غير صحيح');
      const s = snapshot();
      const c = s.consignments.find(x => x.id === cid);
      if (!c) throw new CnValidationError('التصريف غير موجود');
      const after = applyMovement(c.lines, type, input.qty);
      const seq = next(s, type);
      const iid = id('inv');
      const invLines = buildInvoiceLines(after, type, input.qty);
      const invoice: CnInvoice = {
        id: iid, type, seq, number: formatDocNumber(type, seq), consignmentId: cid, consignmentNumber: c.number, customerName: c.customerName,
        date: input.date, notes: (input.notes || '').trim(), lines: invLines, ...invoiceTotals(invLines), ...owner(), createdAt: now(),
      };
      c.lines = after; c.lastInvoiceId = iid; c.updatedAt = now();
      s.invoices.push(invoice);
      save(s);
      return invoice;
    },
    async editInvoice(invoiceId, input) {
      const s = snapshot();
      const inv = s.invoices.find(i => i.id === invoiceId);
      if (!inv) throw new CnValidationError('الفاتورة غير موجودة');
      const c = s.consignments.find(x => x.id === inv.consignmentId);
      if (!c) throw new CnValidationError('التصريف غير موجود');
      const { lines, invoiceLines } = applyInvoiceEdit(c, inv, s.products, input);
      const by = user.email || user.uid;
      const editRev = (c.editRev || 0) + 1;
      inv.editHistory = [...(inv.editHistory || []), historyEntry(inv, by, new Date().toISOString())].slice(-EDIT_HISTORY_MAX);
      Object.assign(inv, { lines: invoiceLines, ...invoiceTotals(invoiceLines), date: input.date, notes: (input.notes || '').trim(), editRev, updatedBy: by, updatedAt: now() });
      Object.assign(c, { lines, editRev, lastEditInvoiceId: inv.id, updatedBy: by, updatedAt: now() }, inv.type === 'delivery' ? { date: input.date } : {});
      save(s);
      return { ...inv };
    },
    async createWithdrawal(input) {
      const s = snapshot();
      const lines = buildWithdrawalLines(s.products, input);
      const seq = next(s, 'withdraw');
      const invoice: CnInvoice = {
        id: id('wdr'), type: 'withdraw', seq, number: formatDocNumber('withdraw', seq), consignmentId: '', consignmentNumber: '',
        customerName: input.customerName.trim(), date: input.date, notes: (input.notes || '').trim(), lines, ...invoiceTotals(lines), ...owner(), createdAt: now(),
      };
      s.invoices.push(invoice);
      save(s);
      return invoice;
    },
    async deleteWithdrawal(wid) {
      const s = snapshot();
      s.invoices = s.invoices.filter(i => !(i.id === wid && i.type === 'withdraw'));
      save(s);
    },
    async deleteConsignment(cid) {
      const s = snapshot();
      s.consignments = s.consignments.filter(c => c.id !== cid);
      s.invoices = s.invoices.filter(i => i.consignmentId !== cid);
      save(s);
    },
  };
}
