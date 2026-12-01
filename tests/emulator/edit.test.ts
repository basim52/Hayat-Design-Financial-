import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { doc, getDoc, updateDoc, writeBatch } from 'firebase/firestore';
import { ABU, UMM, STRANGER, client, clearDb, closeAll, denied } from './env.ts';
import { createFirestoreStore } from '../../src/consignment/store.ts';

beforeEach(clearDb);
after(closeAll);

async function seed() {
  const db = client(ABU.uid, ABU.email);
  const a = createFirestoreStore(db, ABU);
  const p1 = await a.addProduct({ name: 'ستيكر', price: 3.5 });
  const p2 = await a.addProduct({ name: 'تعليقة', price: 15 });
  const { consignment, invoice } = await a.createConsignment({ customerName: 'مكتبة الحياة', date: '2026-12-01', items: [{ productId: p1.id, qty: 10 }, { productId: p2.id, qty: 4 }] });
  const sold = await a.recordMovement(consignment.id, 'sold', { date: '2026-12-01', qty: { [p1.id]: 3 } });
  const ret = await a.recordMovement(consignment.id, 'return', { date: '2026-12-01', qty: { [p2.id]: 1 } });
  return { db, a, p1, p2, consignment, invoice, sold, ret };
}

test('existing (pre-edit) delivery and sold invoices can be edited in place under the rules, by either account', async () => {
  const { db, a, p1, p2, consignment, invoice, sold } = await seed();
  const b = createFirestoreStore(client(UMM.uid, UMM.email), UMM);
  const d = await b.editInvoice(invoice.id, { date: '2026-12-02', notes: 'تعديل', items: [{ productId: p1.id, qty: 12, price: 4 }, { productId: p2.id, qty: 4, price: 15 }] });
  assert.equal(d.number, invoice.number);
  const s = await a.editInvoice(sold.id, { date: '2026-12-02', items: [{ productId: p1.id, qty: 5, price: 4 }] });
  assert.equal(s.number, sold.number);
  const c = (await getDoc(doc(db, 'consignments', consignment.id))).data()!;
  assert.deepEqual(c.lines.map((l: any) => [l.delivered, l.sold, l.returned, l.price]), [[12, 5, 0, 4], [4, 0, 1, 15]]);
  assert.equal(c.editRev, 2);
  const si = (await getDoc(doc(db, 'consignmentInvoices', sold.id))).data()!;
  assert.deepEqual([si.totalQty, si.totalAmount, si.editHistory.length, si.editHistory[0].totalQty, si.updatedBy], [5, 20, 1, 3, ABU.email]);
  // business rule re-checked on the server copy
  await assert.rejects(a.editInvoice(invoice.id, { date: '2026-12-02', items: [{ productId: p1.id, qty: 4, price: 4 }, { productId: p2.id, qty: 4, price: 15 }] }), /لا تقل عن المباع/);
});

test('rules: an invoice or its consignment cannot be edited alone; return invoices, numbers and strangers refused', async () => {
  const { db, consignment, invoice, ret } = await seed();
  const c = (await getDoc(doc(db, 'consignments', consignment.id))).data()!;
  const inv = (await getDoc(doc(db, 'consignmentInvoices', invoice.id))).data()!;
  // invoice alone
  await denied(updateDoc(doc(db, 'consignmentInvoices', invoice.id), { totalAmount: 1, editRev: 1 }));
  // consignment alone (claims an edit of an invoice that was not touched)
  await denied(updateDoc(doc(db, 'consignments', consignment.id), { editRev: 1, lastEditInvoiceId: invoice.id, lines: c.lines }));
  // together, but changing the invoice number
  let b = writeBatch(db);
  b.update(doc(db, 'consignments', consignment.id), { editRev: 1, lastEditInvoiceId: invoice.id, lines: c.lines });
  b.update(doc(db, 'consignmentInvoices', invoice.id), { editRev: 1, number: 'DLV-9999' });
  await denied(b.commit());
  // together, on a return invoice
  b = writeBatch(db);
  b.update(doc(db, 'consignments', consignment.id), { editRev: 1, lastEditInvoiceId: ret.id, lines: c.lines });
  b.update(doc(db, 'consignmentInvoices', ret.id), { editRev: 1, notes: 'x' });
  await denied(b.commit());
  // skipping a revision
  b = writeBatch(db);
  b.update(doc(db, 'consignments', consignment.id), { editRev: 2, lastEditInvoiceId: invoice.id, lines: c.lines });
  b.update(doc(db, 'consignmentInvoices', invoice.id), { editRev: 2, notes: 'x' });
  await denied(b.commit());
  // stranger
  const x = client(STRANGER.uid, STRANGER.email);
  b = writeBatch(x);
  b.update(doc(x, 'consignments', consignment.id), { editRev: 1, lastEditInvoiceId: invoice.id, lines: c.lines });
  b.update(doc(x, 'consignmentInvoices', invoice.id), { editRev: 1, notes: 'x' });
  await denied(b.commit());
  // the valid pair passes
  b = writeBatch(db);
  b.update(doc(db, 'consignments', consignment.id), { editRev: 1, lastEditInvoiceId: invoice.id, lines: c.lines });
  b.update(doc(db, 'consignmentInvoices', invoice.id), { editRev: 1, notes: 'ok', lines: inv.lines });
  await b.commit();
});

test('concurrent edits from both accounts serialize (retry) without losing a revision', async () => {
  const { p1, consignment, sold } = await seed();
  const a = createFirestoreStore(client(ABU.uid, ABU.email), ABU);
  const b = createFirestoreStore(client(UMM.uid, UMM.email), UMM);
  await Promise.all([
    a.editInvoice(sold.id, { date: '2026-12-02', items: [{ productId: p1.id, qty: 4, price: 3.5 }] }),
    b.editInvoice(sold.id, { date: '2026-12-02', items: [{ productId: p1.id, qty: 6, price: 3.5 }] }),
  ]);
  const c = (await getDoc(doc(client(ABU.uid, ABU.email), 'consignments', consignment.id))).data()!;
  const s = (await getDoc(doc(client(ABU.uid, ABU.email), 'consignmentInvoices', sold.id))).data()!;
  assert.equal(c.editRev, 2);
  assert.equal(c.lines[0].sold, s.lines[0].qty); // consignment and invoice agree
  assert.equal(s.editHistory.length, 2);
});
