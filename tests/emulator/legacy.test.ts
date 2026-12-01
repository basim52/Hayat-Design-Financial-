import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { doc, getDoc, setDoc, writeBatch } from 'firebase/firestore';
import { ABU, UMM, client, clearDb, closeAll, denied, HOST, PORT, PROJECT } from './env.ts';
import { createFirestoreStore, type CnState } from '../../src/consignment/store.ts';
import { barcodeForSeq } from '../../src/consignment/barcode.ts';

const SCRIPT = fileURLToPath(new URL('../../scripts/consignment-import/import.mjs', import.meta.url));
const runImport = () => JSON.parse(execFileSync('node', [SCRIPT, '--emulator', '--host', `${HOST}:${PORT}`, '--project', PROJECT, '--uid', ABU.uid, '--email', ABU.email]).toString().split('\n')[0]);
const stateOf = (store: ReturnType<typeof createFirestoreStore>) => new Promise<CnState>(res => { const u = store.subscribe(s => { if (s.ready) { u(); res(s); } }); });

beforeEach(clearDb);
after(closeAll);

test('import of 16 legacy products is idempotent and sets the barcode counter to 30', async () => {
  const first = runImport();
  assert.deepEqual([first.toCreate, first.counterBefore, first.counterAfter], [16, 0, 30]);
  const again = runImport();
  assert.deepEqual([again.alreadyPresent, again.toCreate, again.counterAfter], [16, 0, 30]);
  const db = client(ABU.uid, ABU.email);
  const s = await stateOf(createFirestoreStore(db, ABU));
  assert.equal(s.products.length, 16);
  assert.ok(s.products.every(p => p.legacy && p.seq === 0 && p.nameEn));
  assert.equal((await getDoc(doc(db, 'consignmentCounters', 'barcode'))).data()!.last, 30);
});

test('app works on top of imported products under the rules: edit, English names, next auto barcode, use in documents', async () => {
  runImport();
  const a = createFirestoreStore(client(ABU.uid, ABU.email), ABU);
  const b = createFirestoreStore(client(UMM.uid, UMM.email), UMM);
  // either family account can edit an imported product (barcode kept), including the English fields
  await b.updateProduct('6281001000128', { name: 'ستيكر', description: 'ستيكر A5 لتزيين الدفاتر', price: 4, nameEn: 'Sticker A5', descEn: 'Notebook sticker' });
  const p = (await getDoc(doc(client(ABU.uid, ABU.email), 'consignmentProducts', '6281001000128'))).data()!;
  assert.deepEqual([p.price, p.nameEn, p.legacy, p.barcode, p.userId], [4, 'Sticker A5', true, '6281001000128', ABU.uid]);
  // next auto barcode continues after the imported range
  const n = await a.addProduct({ name: 'منتج جديد', price: 7, nameEn: 'New item' });
  assert.equal(n.barcode, barcodeForSeq(31));
  assert.equal(n.nameEn, 'New item');
  // imported products go on delivery and withdrawal documents, carrying the English name
  const { invoice } = await a.createConsignment({ customerName: 'مكتبة الحياة', date: '2026-12-01', items: [{ productId: '6281001000128', qty: 5 }, { productId: '6283344556677', qty: 2 }] });
  assert.equal(invoice.totalAmount, 5 * 4 + 2 * 18);
  assert.equal(invoice.lines.find(l => l.productId === '6283344556677')!.nameEn, 'Soft & Sweet Freshon');
  const w = await b.createWithdrawal({ customerName: 'مكتبة الحياة', date: '2026-12-01', items: [{ productId: '6281100123456', qty: 3 }] });
  assert.equal(w.lines[0].nameEn, 'Quran Bookmark');
});

test('auto barcodes skip any number whose 12-digit body an imported code already uses', async () => {
  // an imported code with a wrong check digit on the body of seq 1 (628100100001 + 9), counter not set
  await fetch(`http://${HOST}:${PORT}/v1/projects/${PROJECT}/databases/(default)/documents/consignmentProducts?documentId=6281001000019`, {
    method: 'POST', headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields: { barcode: { stringValue: '6281001000019' }, seq: { integerValue: '0' }, legacy: { booleanValue: true }, name: { stringValue: 'قديم' }, price: { doubleValue: 1 }, userId: { stringValue: ABU.uid } } }),
  });
  const a = createFirestoreStore(client(ABU.uid, ABU.email), ABU);
  const p = await a.addProduct({ name: 'جديد', price: 1 });
  assert.equal(p.barcode, barcodeForSeq(2)); // seq 1 (6281001000013) skipped: same body as the imported code
  assert.equal((await getDoc(doc(client(ABU.uid, ABU.email), 'consignmentCounters', 'barcode'))).data()!.last, 2);
});

test('clients still cannot create a product with a hand-typed barcode (imports go through the admin path only)', async () => {
  const db = client(ABU.uid, ABU.email);
  const batch = writeBatch(db);
  batch.set(doc(db, 'consignmentCounters', 'barcode'), { last: 1 });
  batch.set(doc(db, 'consignmentProducts', '6283344556677'), { barcode: '6283344556677', seq: 1, legacy: true, name: 'x', price: 1, userId: ABU.uid });
  await denied(batch.commit());
  await denied(setDoc(doc(db, 'consignmentProducts', '6283344556677'), { barcode: '6283344556677', seq: 0, legacy: true, name: 'x', price: 1, userId: ABU.uid }));
});
