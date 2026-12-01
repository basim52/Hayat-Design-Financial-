import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { collection, getDocs } from 'firebase/firestore';
import { createFirestoreStore } from '../../src/consignment/store.ts';
import { isValidEan13 } from '../../src/consignment/barcode.ts';
import { ABU, UMM, client, clearDb, closeAll } from './env.ts';

beforeEach(clearDb);
after(closeAll);

const abu = () => createFirestoreStore(client(ABU.uid, ABU.email), ABU);
const umm = () => createFirestoreStore(client(UMM.uid, UMM.email), UMM);

test('concurrent product adds from both accounts get unique, gap-free sequential barcodes', async () => {
  const a = abu(); const b = umm();
  const results = await Promise.all(Array.from({ length: 24 }, (_, i) => (i % 2 ? a : b).addProduct({ name: `منتج ${i}`, price: 5 + i })));
  const seqs = results.map(p => p.seq).sort((x, y) => x - y);
  assert.deepEqual(seqs, Array.from({ length: 24 }, (_, i) => i + 1));
  assert.equal(new Set(results.map(p => p.barcode)).size, 24);
  assert.ok(results.every(p => isValidEan13(p.barcode) && p.barcode.startsWith('628100')));
});

test('full flow under the rules: delivery, sold, return, limits, delete', async () => {
  const a = abu(); const b = umm();
  const p1 = await a.addProduct({ name: 'ستيكر A5', price: 3.5 });
  const p2 = await b.addProduct({ name: 'تعليقة باب', price: 15 });
  const { consignment, invoice } = await a.createConsignment({ customerName: 'مكتبة الحياة', date: '2026-12-01', items: [{ productId: p1.id, qty: 90 }, { productId: p2.id, qty: 22 }] });
  assert.equal(invoice.number, 'DLV-0001');
  assert.equal(invoice.totalAmount, 645);
  const sold = await b.recordMovement(consignment.id, 'sold', { date: '2026-12-05', qty: { [p1.id]: 50, [p2.id]: 2 } });
  assert.equal(sold.number, 'SAL-0001');
  assert.equal(sold.totalAmount, 205);
  await assert.rejects(a.recordMovement(consignment.id, 'return', { date: '2026-12-06', qty: { [p1.id]: 41 } }), /المتبقي 40/);
  const ret = await a.recordMovement(consignment.id, 'return', { date: '2026-12-06', qty: { [p1.id]: 40, [p2.id]: 20 } });
  assert.equal(ret.number, 'RET-0001');
  await assert.rejects(b.recordMovement(consignment.id, 'sold', { date: '2026-12-07', qty: { [p1.id]: 1 } }));

  let state: any;
  await new Promise<void>(res => { const u = a.subscribe(s => { if (s.ready) { state = s; u(); res(); } }); });
  assert.equal(state.invoices.length, 3);
  const c = state.consignments[0];
  assert.deepEqual(c.lines.map((l: any) => [l.delivered, l.sold, l.returned]), [[90, 50, 40], [22, 2, 20]]);

  await assert.rejects(a.deleteProduct(p1.id), /مستخدم/);
  await b.deleteConsignment(consignment.id);
  const dbA = client(ABU.uid, ABU.email);
  assert.equal((await getDocs(collection(dbA, 'consignments'))).size, 0);
  assert.equal((await getDocs(collection(dbA, 'consignmentInvoices'))).size, 0);
  assert.equal((await getDocs(collection(dbA, 'consignmentProducts'))).size, 2);
});

test('two people selling the same stock at once cannot oversell', async () => {
  const a = abu(); const b = umm();
  const p = await a.addProduct({ name: 'فاصل كتب', price: 5 });
  const { consignment } = await a.createConsignment({ customerName: 'مكتبة الحياة', date: '2026-12-01', items: [{ productId: p.id, qty: 49 }] });
  const r = await Promise.allSettled([
    a.recordMovement(consignment.id, 'sold', { date: '2026-12-02', qty: { [p.id]: 30 } }),
    b.recordMovement(consignment.id, 'sold', { date: '2026-12-02', qty: { [p.id]: 30 } }),
  ]);
  assert.equal(r.filter(x => x.status === 'fulfilled').length, 1);
  assert.equal(r.filter(x => x.status === 'rejected').length, 1);
});

test('a deleted product barcode is never handed out again', async () => {
  const a = abu();
  const p1 = await a.addProduct({ name: 'أ', price: 1 });
  await a.deleteProduct(p1.id);
  const p2 = await a.addProduct({ name: 'ب', price: 1 });
  assert.equal(p2.seq, 2);
  assert.notEqual(p2.barcode, p1.barcode);
});

test('standalone withdrawal works under the rules and keeps its own numbering', async () => {
  const a = abu(); const b = umm();
  const p = await a.addProduct({ name: 'منتج قديم', price: 12 });
  const w1 = await a.createWithdrawal({ customerName: 'مكتبة الحياة', date: '2026-12-02', items: [{ productId: p.id, qty: 40 }] });
  const w2 = await b.createWithdrawal({ customerName: 'مكتبة الحياة', date: '2026-12-03', items: [{ productId: p.id, qty: 3 }] });
  assert.deepEqual([w1.number, w2.number], ['WDR-0001', 'WDR-0002']);
  await assert.rejects(a.deleteProduct(p.id), /مستخدم/);
  const res = await Promise.all(Array.from({ length: 8 }, (_, i) => (i % 2 ? a : b).createWithdrawal({ customerName: 'x', date: '2026-12-04', items: [{ productId: p.id, qty: 1 }] })));
  assert.deepEqual(res.map(r => r.seq).sort((x, y) => x - y), [3, 4, 5, 6, 7, 8, 9, 10]);
  await b.deleteWithdrawal(w2.id);
  const dbA = client(ABU.uid, ABU.email);
  assert.equal((await getDocs(collection(dbA, 'consignmentInvoices'))).size, 9);
});
