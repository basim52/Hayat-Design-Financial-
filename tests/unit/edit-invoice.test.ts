import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyInvoiceEdit, applyMovement, buildDeliveryLines, buildInvoiceLines, consignmentTotals, CnValidationError, invoiceTotals, type CnInvoice, type Consignment } from '../../src/consignment/logic.ts';
import { createLocalStore } from '../../src/consignment/store.ts';
import { MemoryStorage, SAMPLE_PRODUCTS } from './helpers.ts';

const products = SAMPLE_PRODUCTS.map((p, i) => ({ ...p, id: `p${i}`, barcode: `b${i}`, seq: i + 1, description: p.description || '', userId: 'u' })) as any[];
function setup() {
  const lines0 = buildDeliveryLines(products, { customerName: 'مكتبة الحياة', date: '2026-12-01', items: [{ productId: 'p0', qty: 10 }, { productId: 'p1', qty: 5 }] });
  const c: Consignment = { id: 'c1', seq: 1, number: 'CN-0001', customerName: 'مكتبة الحياة', date: '2026-12-01', notes: '', lines: lines0, lastInvoiceId: 'd1', userId: 'u' };
  const dl = buildInvoiceLines(lines0, 'delivery');
  const delivery = { id: 'd1', type: 'delivery', seq: 1, number: 'DLV-0001', consignmentId: 'c1', consignmentNumber: 'CN-0001', customerName: c.customerName, date: c.date, notes: '', lines: dl, ...invoiceTotals(dl), userId: 'u' } as CnInvoice;
  const after = applyMovement(lines0, 'sold', { p0: 4 });
  const after2 = applyMovement(after, 'return', { p0: 2 });
  c.lines = after2;
  const sl = buildInvoiceLines(after, 'sold', { p0: 4 });
  const sold = { ...delivery, id: 's1', type: 'sold', number: 'SAL-0001', lines: sl, ...invoiceTotals(sl) } as CnInvoice;
  return { c, delivery, sold };
}

test('edit delivery: change qty/price, add product, recompute; cannot go below sold+returned or remove a used product', () => {
  const { c, delivery } = setup();
  const r = applyInvoiceEdit(c, delivery, products, { date: '2026-12-02', items: [{ productId: 'p0', qty: 12, price: 4 }, { productId: 'p2', qty: 3, price: 5 }] });
  assert.deepEqual(r.lines.map(l => [l.productId, l.delivered, l.sold, l.returned, l.price]), [['p0', 12, 4, 2, 4], ['p2', 3, 0, 0, 5]]); // p1 (unused) removed
  assert.deepEqual(invoiceTotals(r.invoiceLines), { totalQty: 15, totalAmount: 63 });
  assert.equal(consignmentTotals({ lines: r.lines }).remaining.qty, 6 + 3);
  assert.throws(() => applyInvoiceEdit(c, delivery, products, { date: '2026-12-02', items: [{ productId: 'p0', qty: 5, price: 3.5 }] }), /لا تقل عن المباع \+ المرجع \(6\)/);
  assert.throws(() => applyInvoiceEdit(c, delivery, products, { date: '2026-12-02', items: [{ productId: 'p1', qty: 5, price: 15 }] }), /لا يمكن حذفه/);
  assert.throws(() => applyInvoiceEdit(c, delivery, products, { date: 'x', items: [{ productId: 'p0', qty: 10, price: 3.5 }] }), CnValidationError);
});

test('edit sold: quantities move the consignment sold count; capped by what is available; return/withdraw not editable', () => {
  const { c, sold } = setup();
  const r = applyInvoiceEdit(c, sold, products, { date: '2026-12-03', items: [{ productId: 'p0', qty: 8, price: 3.5 }, { productId: 'p1', qty: 2, price: 15 }] });
  assert.deepEqual(r.lines.map(l => [l.delivered, l.sold, l.returned]), [[10, 8, 2], [5, 2, 0]]);
  assert.deepEqual(invoiceTotals(r.invoiceLines), { totalQty: 10, totalAmount: 58 });
  assert.throws(() => applyInvoiceEdit(c, sold, products, { date: '2026-12-03', items: [{ productId: 'p0', qty: 9, price: 3.5 }] }), /المتاح للبيع 8 فقط/);
  assert.throws(() => applyInvoiceEdit(c, sold, products, { date: '2026-12-03', items: [{ productId: 'p3', qty: 1, price: 30 }] }), /غير موجود في هذا التصريف/);
  assert.throws(() => applyInvoiceEdit(c, { ...sold, type: 'return' }, products, { date: '2026-12-03', items: [{ productId: 'p0', qty: 1, price: 3.5 }] }), /لا يُعدَّل/);
});

test('guest store: edit keeps the number, records history and updatedBy', async () => {
  const store = createLocalStore({ uid: 'g', email: 'g@x' }, new MemoryStorage() as unknown as Storage);
  const a = await store.addProduct({ name: 'ستيكر', price: 3.5 });
  const { consignment, invoice } = await store.createConsignment({ customerName: 'مكتبة الحياة', date: '2026-12-01', items: [{ productId: a.id, qty: 10 }] });
  const s1 = await store.recordMovement(consignment.id, 'sold', { date: '2026-12-01', qty: { [a.id]: 3 } });
  const e1 = await store.editInvoice(invoice.id, { date: '2026-12-01', items: [{ productId: a.id, qty: 20, price: 4 }] });
  const e2 = await store.editInvoice(s1.id, { date: '2026-12-02', notes: 'تصحيح', items: [{ productId: a.id, qty: 5, price: 4 }] });
  assert.deepEqual([e1.number, e2.number], [invoice.number, s1.number]);
  assert.equal(e2.editHistory!.length, 1);
  assert.equal(e2.editHistory![0].totalQty, 3);
  assert.equal(e2.updatedBy, 'g@x');
  let st: any; store.subscribe(s => (st = s))();
  assert.equal(st.invoices.length, 2);
  assert.deepEqual([st.consignments[0].lines[0].delivered, st.consignments[0].lines[0].sold, st.consignments[0].editRev], [20, 5, 2]);
});
