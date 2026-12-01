import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyMovement, buildDeliveryLines, buildInvoiceLines, consignmentStatus, consignmentTotals, filterConsignments, formatDocNumber, formatSar,
  invoiceTotals, productReport, remaining, sectionTotals, validateMovement, CnValidationError, type CnProduct, type Consignment,
} from '../../src/consignment/logic.ts';
import { barcodeForSeq } from '../../src/consignment/barcode.ts';
import { SAMPLE_PRODUCTS } from './helpers.ts';

const products: CnProduct[] = SAMPLE_PRODUCTS.map((p, i) => ({ id: barcodeForSeq(i + 1), barcode: barcodeForSeq(i + 1), seq: i + 1, name: p.name, description: p.description, price: p.price, userId: 'u' }));
const delivery = () => buildDeliveryLines(products, { customerName: 'مكتبة الحياة', date: '2026-12-01', items: SAMPLE_PRODUCTS.map((p, i) => ({ productId: products[i].id, qty: p.qty })) });

test('delivery invoice reproduces the sample totals (233 pieces, 1,868.00 ر.س)', () => {
  const lines = delivery();
  const inv = buildInvoiceLines(lines, 'delivery');
  assert.deepEqual(invoiceTotals(inv), { totalQty: 233, totalAmount: 1868 });
  assert.equal(formatSar(1868), '1,868.00 ر.س');
  assert.equal(formatSar(3.5), '3.50 ر.س');
  assert.equal(formatDocNumber('delivery', 7), 'DLV-0007');
});

test('delivery input validation', () => {
  assert.throws(() => buildDeliveryLines(products, { customerName: '', date: '2026-12-01', items: [{ productId: products[0].id, qty: 1 }] }), CnValidationError);
  assert.throws(() => buildDeliveryLines(products, { customerName: 'x', date: 'bad', items: [{ productId: products[0].id, qty: 1 }] }), CnValidationError);
  assert.throws(() => buildDeliveryLines(products, { customerName: 'x', date: '2026-12-01', items: [] }), CnValidationError);
  assert.throws(() => buildDeliveryLines(products, { customerName: 'x', date: '2026-12-01', items: [{ productId: products[0].id, qty: 1.5 }] }), CnValidationError);
  assert.throws(() => buildDeliveryLines(products, { customerName: 'x', date: '2026-12-01', items: [{ productId: products[0].id, qty: 2 }, { productId: products[0].id, qty: 1 }] }), CnValidationError);
  assert.throws(() => buildDeliveryLines(products, { customerName: 'x', date: '2026-12-01', items: [{ productId: 'nope', qty: 1 }] }), CnValidationError);
});

test('sold + returned can never exceed delivered; remaining is shown per line', () => {
  let lines = delivery();
  const sticker = products[0].id;
  lines = applyMovement(lines, 'sold', { [sticker]: 60 });
  assert.equal(remaining(lines[0]), 30);
  assert.throws(() => applyMovement(lines, 'return', { [sticker]: 31 }), /المتبقي 30/);
  assert.throws(() => applyMovement(lines, 'sold', { [sticker]: -1 }));
  assert.throws(() => applyMovement(lines, 'sold', { [sticker]: 2.5 }));
  assert.throws(() => applyMovement(lines, 'sold', {}));
  assert.throws(() => applyMovement(lines, 'sold', { unknown: 1 }));
  lines = applyMovement(lines, 'return', { [sticker]: 30 });
  assert.equal(remaining(lines[0]), 0);
  assert.throws(() => applyMovement(lines, 'sold', { [sticker]: 1 }));
  assert.deepEqual(validateMovement(lines, { [products[1].id]: 22 }), []);
});

test('random movements keep the invariant on every line', () => {
  let lines = delivery();
  let seed = 7;
  const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  for (let k = 0; k < 2000; k++) {
    const l = lines[rnd(lines.length)];
    const q = rnd(Math.max(1, l.delivered)) + 1;
    const type = rnd(2) ? 'sold' : 'return';
    const ok = validateMovement(lines, { [l.productId]: q }).length === 0;
    if (ok) lines = applyMovement(lines, type, { [l.productId]: q });
    else assert.throws(() => applyMovement(lines, type, { [l.productId]: q }));
    for (const x of lines) { assert.ok(x.sold + x.returned <= x.delivered); assert.ok(remaining(x) >= 0); }
  }
});

test('sold and return invoices carry only their own quantities and snapshots', () => {
  let lines = delivery();
  const q = { [products[0].id]: 80, [products[1].id]: 20 };
  lines = applyMovement(lines, 'sold', q);
  const sold = buildInvoiceLines(lines, 'sold', q);
  assert.equal(sold.length, 2);
  assert.deepEqual(invoiceTotals(sold), { totalQty: 100, totalAmount: 80 * 3.5 + 20 * 15 });
  const rq = Object.fromEntries(lines.map(l => [l.productId, remaining(l)]));
  lines = applyMovement(lines, 'return', rq);
  const ret = buildInvoiceLines(lines, 'return', rq);
  assert.equal(invoiceTotals(ret).totalQty, 133);
  const c = { lines } as Consignment;
  const t = consignmentTotals(c);
  assert.equal(t.delivered.qty, 233); assert.equal(t.sold.qty, 100); assert.equal(t.returned.qty, 133); assert.equal(t.remaining.qty, 0);
  assert.equal(t.delivered.amount, 1868); assert.equal(t.sold.amount + t.returned.amount, 1868);
  assert.equal(consignmentStatus(c), 'closed');
});

test('section and product reports aggregate across consignments; filters work', () => {
  const a = { id: 'a', customerName: 'مكتبة الحياة', date: '2026-11-01', lines: applyMovement(delivery(), 'sold', { [products[0].id]: 10 }) } as Consignment;
  const b = { id: 'b', customerName: 'مكتبة أخرى', date: '2026-12-01', lines: delivery() } as Consignment;
  const all = sectionTotals([a, b]);
  assert.equal(all.delivered.qty, 466); assert.equal(all.sold.qty, 10); assert.equal(all.remaining.qty, 456);
  const rep = productReport([a, b]);
  const sticker = rep.find(r => r.productId === products[0].id)!;
  assert.equal(sticker.delivered.qty, 180); assert.equal(sticker.sold.qty, 10); assert.equal(sticker.sold.amount, 35); assert.equal(sticker.consignments, 2);
  assert.equal(filterConsignments([a, b], { customer: '__all__' }).length, 2);
  assert.equal(filterConsignments([a, b], { customer: 'مكتبة أخرى' }).length, 1);
  assert.equal(filterConsignments([a, b], { from: '2026-11-15' }).length, 1);
  assert.equal(filterConsignments([a, b], { to: '2026-11-15' })[0].id, 'a');
});

test('standalone withdrawal (سحب مستقل): not capped by any delivery, validated, reported separately', async () => {
  const { buildWithdrawalLines, filterWithdrawals, withdrawalTotals, productWithdrawalReport, INVOICE_LABELS, NUMBER_PREFIX } = await import('../../src/consignment/logic.ts');
  assert.equal(NUMBER_PREFIX.withdraw, 'WDR');
  assert.ok(INVOICE_LABELS.withdraw.includes('سحب'));
  const lines = buildWithdrawalLines(products, { customerName: 'مكتبة الحياة', date: '2026-12-01', items: [{ productId: products[0].id, qty: 500 }, { productId: products[1].id, qty: 3 }] });
  assert.equal(lines.length, 2);
  assert.deepEqual(invoiceTotals(lines), { totalQty: 503, totalAmount: 500 * 3.5 + 45 });
  assert.throws(() => buildWithdrawalLines(products, { customerName: '', date: '2026-12-01', items: [{ productId: products[0].id, qty: 1 }] }), CnValidationError);
  assert.throws(() => buildWithdrawalLines(products, { customerName: 'x', date: '2026-12-01', items: [] }), CnValidationError);
  assert.throws(() => buildWithdrawalLines(products, { customerName: 'x', date: '2026-12-01', items: [{ productId: products[0].id, qty: 1.5 }] }), CnValidationError);
  assert.throws(() => buildWithdrawalLines(products, { customerName: 'x', date: '2026-12-01', items: [{ productId: 'nope', qty: 1 }] }), CnValidationError);
  const w = (id: string, customerName: string, date: string, l = lines) => ({ id, type: 'withdraw', customerName, date, lines: l, ...invoiceTotals(l) }) as any;
  const all = [w('a', 'مكتبة الحياة', '2026-11-01'), w('b', 'مكتبة أخرى', '2026-12-01'), { id: 'c', type: 'return', customerName: 'مكتبة الحياة', date: '2026-12-01', lines, totalQty: 1, totalAmount: 1 } as any];
  assert.equal(filterWithdrawals(all, {}).length, 2);
  assert.equal(filterWithdrawals(all, { customer: 'مكتبة أخرى' }).length, 1);
  assert.equal(filterWithdrawals(all, { from: '2026-11-15' })[0].id, 'b');
  assert.deepEqual(withdrawalTotals(filterWithdrawals(all, {})), { qty: 1006, amount: 3590 });
  const rep = productWithdrawalReport(filterWithdrawals(all, {}));
  assert.equal(rep[0].qty, 1000); assert.equal(rep[0].documents, 2);
});
