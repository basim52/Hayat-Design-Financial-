import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLocalStore, CN_LOCAL_KEYS } from '../../src/consignment/store.ts';
import { isValidEan13 } from '../../src/consignment/barcode.ts';
import { MemoryStorage, SAMPLE_PRODUCTS } from './helpers.ts';

const OTHER_SECTION_KEYS = { local_revenues: '[{"id":"r1","amount":10}]', local_expenses: '[]', local_budgets: '[]', local_wastes: '[]', local_invoices: '[{"id":"i1"}]', hayat_finance_settings: '{"storeName":"x"}' };

test('guest store: barcodes are sequential and never reused, flows produce numbered invoices, other sections untouched', async () => {
  const storage = new MemoryStorage();
  for (const [k, v] of Object.entries(OTHER_SECTION_KEYS)) storage.setItem(k, v);
  const store = createLocalStore({ uid: 'guest', email: 'g@x' }, storage as unknown as Storage);
  const added = [];
  for (const p of SAMPLE_PRODUCTS) added.push(await store.addProduct(p));
  assert.deepEqual(added.map(p => p.seq), [1, 2, 3, 4, 5, 6]);
  assert.ok(added.every(p => isValidEan13(p.barcode) && p.id === p.barcode));
  assert.equal(new Set(added.map(p => p.barcode)).size, 6);

  // deleting the newest product must not hand its barcode to the next one
  await store.deleteProduct(added[5].id);
  const again = await store.addProduct(SAMPLE_PRODUCTS[5]);
  assert.equal(again.seq, 7);
  assert.notEqual(again.barcode, added[5].barcode);
  const products = [...added.slice(0, 5), again];

  const { consignment, invoice } = await store.createConsignment({ customerName: 'مكتبة الحياة', date: '2026-12-01', items: SAMPLE_PRODUCTS.map((p, i) => ({ productId: products[i].id, qty: p.qty })) });
  assert.equal(consignment.number, 'CN-0001');
  assert.equal(invoice.number, 'DLV-0001');
  assert.equal(invoice.totalQty, 233);
  assert.equal(invoice.totalAmount, 1868);
  await assert.rejects(store.deleteProduct(products[0].id), /مستخدم/);

  const sold = await store.recordMovement(consignment.id, 'sold', { date: '2026-12-10', qty: { [products[0].id]: 70 } });
  assert.equal(sold.number, 'SAL-0001');
  await assert.rejects(store.recordMovement(consignment.id, 'return', { date: '2026-12-11', qty: { [products[0].id]: 21 } }), /المتبقي 20/);
  const ret = await store.recordMovement(consignment.id, 'return', { date: '2026-12-11', qty: { [products[0].id]: 20 } });
  assert.equal(ret.number, 'RET-0001');

  let state: any;
  store.subscribe(s => (state = s))();
  assert.equal(state.invoices.length, 3);
  assert.deepEqual(state.consignments[0].lines[0], { ...state.consignments[0].lines[0], delivered: 90, sold: 70, returned: 20 });

  // separation: other sections' data identical, and the section only writes its own keys
  for (const [k, v] of Object.entries(OTHER_SECTION_KEYS)) assert.equal(storage.getItem(k), v, k);
  const ours = Object.values(CN_LOCAL_KEYS) as string[];
  assert.deepEqual(storage.keys().filter(k => !(k in OTHER_SECTION_KEYS)).sort(), [...ours].sort());

  await store.deleteConsignment(consignment.id);
  store.subscribe(s => (state = s))();
  assert.equal(state.consignments.length, 0);
  assert.equal(state.invoices.length, 0);
});

test('return / withdrawal (مرتجع / سحب) can be taken in several partial steps while the consignment is open', async () => {
  const storage = new MemoryStorage();
  const store = createLocalStore({ uid: 'g' }, storage as unknown as Storage);
  const p = await store.addProduct({ name: 'ستيكر A5', price: 3.5 });
  const { consignment } = await store.createConsignment({ customerName: 'مكتبة الحياة', date: '2026-12-01', items: [{ productId: p.id, qty: 90 }] });
  const r1 = await store.recordMovement(consignment.id, 'return', { date: '2026-12-02', qty: { [p.id]: 10 } });
  const s1 = await store.recordMovement(consignment.id, 'sold', { date: '2026-12-05', qty: { [p.id]: 30 } });
  const r2 = await store.recordMovement(consignment.id, 'return', { date: '2026-12-09', qty: { [p.id]: 5 } });
  assert.deepEqual([r1.number, s1.number, r2.number], ['RET-0001', 'SAL-0001', 'RET-0002']);
  await assert.rejects(store.recordMovement(consignment.id, 'return', { date: '2026-12-10', qty: { [p.id]: 46 } }), /المتبقي 45/);
  const r3 = await store.recordMovement(consignment.id, 'return', { date: '2026-12-10', qty: { [p.id]: 45 } });
  assert.equal(r3.number, 'RET-0003');
  let state: any;
  store.subscribe(s => (state = s))();
  const l = state.consignments[0].lines[0];
  assert.deepEqual([l.delivered, l.sold, l.returned], [90, 30, 60]);
  await assert.rejects(store.recordMovement(consignment.id, 'return', { date: '2026-12-11', qty: { [p.id]: 1 } }));
});

test('guest store: standalone withdrawal with a product added on the spot; own WDR numbers; consignments untouched', async () => {
  const storage = new MemoryStorage();
  const store = createLocalStore({ uid: 'g' }, storage as unknown as Storage);
  const a = await store.addProduct({ name: 'ستيكر A5', price: 3.5 });
  const { consignment } = await store.createConsignment({ customerName: 'مكتبة الحياة', date: '2026-12-01', items: [{ productId: a.id, qty: 10 }] });
  const old = await store.addProduct({ name: 'منتج قديم غير مسجل', description: 'كان عند المكتبة', price: 12 });
  assert.equal(old.seq, 2);
  const w1 = await store.createWithdrawal({ customerName: 'مكتبة الحياة', date: '2026-12-02', items: [{ productId: old.id, qty: 7 }, { productId: a.id, qty: 50 }] });
  const w2 = await store.createWithdrawal({ customerName: 'مكتبة أخرى', date: '2026-12-03', items: [{ productId: old.id, qty: 1 }] });
  assert.deepEqual([w1.number, w2.number], ['WDR-0001', 'WDR-0002']);
  assert.equal(w1.consignmentId, '');
  assert.equal(w1.totalAmount, 7 * 12 + 50 * 3.5);
  let state: any;
  store.subscribe(s => (state = s))();
  assert.deepEqual(state.consignments[0].lines[0], { ...state.consignments[0].lines[0], delivered: 10, sold: 0, returned: 0 });
  assert.equal(state.consignments[0].id, consignment.id);
  await assert.rejects(store.deleteProduct(old.id), /مستخدم/);
  await store.deleteWithdrawal(w2.id);
  const w3 = await store.createWithdrawal({ customerName: 'مكتبة الحياة', date: '2026-12-04', items: [{ productId: old.id, qty: 2 }] });
  assert.equal(w3.number, 'WDR-0003'); // numbers never reused
  await store.deleteConsignment(consignment.id);
  store.subscribe(s => (state = s))();
  assert.deepEqual(state.invoices.map((i: any) => i.number).sort(), ['WDR-0001', 'WDR-0003']);
});
