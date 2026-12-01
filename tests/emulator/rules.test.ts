import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { doc, setDoc, getDoc, getDocs, collection, updateDoc, deleteDoc, writeBatch, addDoc, serverTimestamp } from 'firebase/firestore';
import { createFirestoreStore } from '../../src/consignment/store.ts';
import { barcodeForSeq } from '../../src/consignment/barcode.ts';
import { ABU, UMM, STRANGER, client, clearDb, closeAll, denied } from './env.ts';

beforeEach(clearDb);
after(closeAll);

test('only the two family accounts can read or write the section', async () => {
  const s = client(STRANGER.uid, STRANGER.email);
  const anon = client(null);
  await denied(getDocs(collection(s, 'consignmentProducts')));
  await denied(getDocs(collection(anon, 'consignments')));
  await denied(createFirestoreStore(s, STRANGER).addProduct({ name: 'x', price: 1 }));
  const umm = client(UMM.uid, UMM.email);
  await getDocs(collection(umm, 'consignmentInvoices'));
});

test('counters only move forward by one and cannot be deleted', async () => {
  const db = client(ABU.uid, ABU.email);
  await createFirestoreStore(db, ABU).addProduct({ name: 'x', price: 1 });
  const ref = doc(db, 'consignmentCounters', 'barcode');
  await denied(setDoc(ref, { last: 5 }));
  await denied(setDoc(ref, { last: 0 }));
  await denied(deleteDoc(ref));
  await denied(setDoc(doc(db, 'consignmentCounters', 'other'), { last: 1 }));
  await denied(setDoc(doc(db, 'consignmentCounters', 'consignment'), { last: 3 }));
});

test('a product cannot be written without taking the next barcode in the same batch', async () => {
  const db = client(ABU.uid, ABU.email);
  const code = barcodeForSeq(1);
  // no counter bump
  await denied(setDoc(doc(db, 'consignmentProducts', code), { barcode: code, seq: 1, name: 'x', price: 1, userId: ABU.uid }));
  // counter bumped but barcode/doc id mismatch
  let b = writeBatch(db);
  b.set(doc(db, 'consignmentCounters', 'barcode'), { last: 1 });
  b.set(doc(db, 'consignmentProducts', barcodeForSeq(2)), { barcode: barcodeForSeq(2), seq: 1, name: 'x', price: 1, userId: ABU.uid });
  await denied(b.commit());
  // someone else's uid
  b = writeBatch(db);
  b.set(doc(db, 'consignmentCounters', 'barcode'), { last: 1 });
  b.set(doc(db, 'consignmentProducts', code), { barcode: code, seq: 1, name: 'x', price: 1, userId: UMM.uid });
  await denied(b.commit());
  // correct batch passes
  b = writeBatch(db);
  b.set(doc(db, 'consignmentCounters', 'barcode'), { last: 1 });
  b.set(doc(db, 'consignmentProducts', code), { barcode: code, seq: 1, name: 'x', price: 1, userId: ABU.uid });
  await b.commit();
  // the next product cannot jump the counter or reuse an older number
  b = writeBatch(db);
  b.set(doc(db, 'consignmentCounters', 'barcode'), { last: 2 });
  b.set(doc(db, 'consignmentProducts', barcodeForSeq(3)), { barcode: barcodeForSeq(3), seq: 2, name: 'y', price: 1, userId: ABU.uid });
  await denied(b.commit());
  // barcode and seq are immutable, other fields editable by both accounts
  const umm = client(UMM.uid, UMM.email);
  await denied(updateDoc(doc(umm, 'consignmentProducts', code), { barcode: barcodeForSeq(9) }));
  await denied(updateDoc(doc(umm, 'consignmentProducts', code), { seq: 9 }));
  await updateDoc(doc(umm, 'consignmentProducts', code), { name: 'جديد', price: 2 });
});

test('quantities change only with a new invoice; invoices are immutable', async () => {
  const db = client(ABU.uid, ABU.email);
  const store = createFirestoreStore(db, ABU);
  const p = await store.addProduct({ name: 'x', price: 2 });
  const { consignment, invoice } = await store.createConsignment({ customerName: 'مكتبة الحياة', date: '2026-12-01', items: [{ productId: p.id, qty: 5 }] });
  const cRef = doc(db, 'consignments', consignment.id);
  const snap = await getDoc(cRef);
  const lines = snap.data()!.lines;
  // silent edit of quantities without an invoice
  await denied(updateDoc(cRef, { lines: [{ ...lines[0], sold: 5 }] }));
  await denied(updateDoc(cRef, { lines: [{ ...lines[0], sold: 5 }], lastInvoiceId: 'fake' }));
  await denied(updateDoc(cRef, { customerName: 'غيره' }));
  // invoices cannot be edited, nor deleted while their consignment exists
  const iRef = doc(db, 'consignmentInvoices', invoice.id);
  await denied(updateDoc(iRef, { totalAmount: 1 }));
  await denied(deleteDoc(iRef));
  // a free-standing invoice that is not linked from its consignment is refused
  const b = writeBatch(db);
  b.set(doc(db, 'consignmentCounters', 'sold'), { last: 1 });
  b.set(doc(db, 'consignmentInvoices', 'loose'), { type: 'sold', seq: 1, consignmentId: consignment.id, userId: ABU.uid, lines: [] });
  await denied(b.commit());
  // the store path (transaction with counter + consignment + invoice) is allowed
  await store.recordMovement(consignment.id, 'sold', { date: '2026-12-02', qty: { [p.id]: 2 } });
  await store.deleteConsignment(consignment.id);
});

test('existing ledger rules are unchanged (regression)', async () => {
  const abu = client(ABU.uid, ABU.email);
  const umm = client(UMM.uid, UMM.email);
  const s = client(STRANGER.uid, STRANGER.email);
  const r = await addDoc(collection(abu, 'revenues'), { userId: ABU.uid, amount: 10, createdAt: serverTimestamp() });
  await denied(addDoc(collection(abu, 'revenues'), { userId: UMM.uid, amount: 10 }));
  await getDoc(doc(umm, 'revenues', r.id));
  await denied(updateDoc(doc(umm, 'revenues', r.id), { userId: UMM.uid }));
  await updateDoc(doc(umm, 'revenues', r.id), { amount: 11 });
  await denied(getDoc(doc(s, 'revenues', r.id)));
  await addDoc(collection(umm, 'invoices'), { userId: UMM.uid, grandTotal: 1 });
  await setDoc(doc(abu, 'users', ABU.uid, 'settings', 'store'), { storeName: 'x' });
  await denied(getDoc(doc(umm, 'users', ABU.uid, 'settings', 'store')));
  await denied(getDocs(collection(abu, 'somethingElse')));
  assert.ok(true);
});

test('standalone withdrawal rules: own counter, no consignment, immutable', async () => {
  const db = client(ABU.uid, ABU.email);
  const store = createFirestoreStore(db, ABU);
  const p = await store.addProduct({ name: 'x', price: 2 });
  const line = { productId: p.id, barcode: p.barcode, name: 'x', description: '', price: 2, qty: 1, delivered: 0, sold: 0, returned: 0 };
  const base = { type: 'withdraw', seq: 1, number: 'WDR-0001', consignmentId: '', consignmentNumber: '', customerName: 'مكتبة الحياة', date: '2026-12-01', notes: '', lines: [line], totalQty: 1, totalAmount: 2, userId: ABU.uid };
  // without bumping the withdraw counter
  await denied(setDoc(doc(db, 'consignmentInvoices', 'w0'), base));
  // counter cannot jump
  await denied(setDoc(doc(db, 'consignmentCounters', 'withdraw'), { last: 2 }));
  // must not claim a consignment
  let b = writeBatch(db);
  b.set(doc(db, 'consignmentCounters', 'withdraw'), { last: 1 });
  b.set(doc(db, 'consignmentInvoices', 'w1'), { ...base, consignmentId: 'abc' });
  await denied(b.commit());
  // empty lines / missing customer refused
  b = writeBatch(db);
  b.set(doc(db, 'consignmentCounters', 'withdraw'), { last: 1 });
  b.set(doc(db, 'consignmentInvoices', 'w1'), { ...base, lines: [] });
  await denied(b.commit());
  b = writeBatch(db);
  b.set(doc(db, 'consignmentCounters', 'withdraw'), { last: 1 });
  b.set(doc(db, 'consignmentInvoices', 'w1'), { ...base, customerName: '' });
  await denied(b.commit());
  // other user's uid refused
  b = writeBatch(db);
  b.set(doc(db, 'consignmentCounters', 'withdraw'), { last: 1 });
  b.set(doc(db, 'consignmentInvoices', 'w1'), { ...base, userId: UMM.uid });
  await denied(b.commit());
  // a sold/return invoice still needs its consignment
  b = writeBatch(db);
  b.set(doc(db, 'consignmentCounters', 'sold'), { last: 1 });
  b.set(doc(db, 'consignmentInvoices', 'loose2'), { ...base, type: 'return' });
  await denied(b.commit());
  // valid batch passes, cannot be edited, can be deleted by either account; stranger cannot
  b = writeBatch(db);
  b.set(doc(db, 'consignmentCounters', 'withdraw'), { last: 1 });
  b.set(doc(db, 'consignmentInvoices', 'w1'), base);
  await b.commit();
  const umm = client(UMM.uid, UMM.email);
  await denied(updateDoc(doc(umm, 'consignmentInvoices', 'w1'), { totalAmount: 1 }));
  await denied(deleteDoc(doc(client(STRANGER.uid, STRANGER.email), 'consignmentInvoices', 'w1')));
  await deleteDoc(doc(umm, 'consignmentInvoices', 'w1'));
  // a delivery invoice still cannot be deleted while its consignment exists
  const { invoice } = await store.createConsignment({ customerName: 'مكتبة الحياة', date: '2026-12-01', items: [{ productId: p.id, qty: 5 }] });
  await denied(deleteDoc(doc(db, 'consignmentInvoices', invoice.id)));
});
