import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { barcodeBody, barcodeForSeq, barcodeSvg, code128Modules, code128Values, isValidEan13, nextFreeSeq, symbologyFor } from '../../src/consignment/barcode.ts';
import { buildDeliveryLines, enNames, productSortKey, type CnProduct } from '../../src/consignment/logic.ts';
import { createLocalStore } from '../../src/consignment/store.ts';
import { MemoryStorage } from './helpers.ts';

const legacy = JSON.parse(readFileSync(new URL('../../scripts/consignment-import/legacy-products.json', import.meta.url), 'utf8')) as { barcode: string; name: string; nameEn: string; price: number; order: number }[];

test('imported list: 16 unique products, barcodes kept as 13 digits, symbology chosen per code', () => {
  assert.equal(legacy.length, 16);
  assert.equal(new Set(legacy.map(p => p.barcode)).size, 16);
  assert.ok(legacy.every(p => /^\d{13}$/.test(p.barcode) && p.nameEn && p.price > 0));
  assert.equal(new Set(legacy.map(p => barcodeBody(p.barcode))).size, 16);
  assert.equal(symbologyFor('6283344556677'), 'ean13'); // the only valid EAN-13 among them
  assert.equal(legacy.filter(p => symbologyFor(p.barcode) === 'code128').length, 15);
  for (const p of legacy) assert.match(barcodeSvg(p.barcode), /^<svg /);
});

test('CODE128: set C for digit pairs, B for an odd last digit, checksum and module widths', () => {
  assert.deepEqual(code128Values('6281001000128').slice(0, 9), [105, 62, 81, 0, 10, 0, 12, 100, 24]);
  const vals = code128Values('6281001000128');
  const check = vals.slice(0, -2).reduce((s, v, i) => s + v * (i === 0 ? 1 : i), 0) % 103;
  assert.equal(vals.at(-2), check);
  assert.equal(code128Modules('6281001000128').length, 11 * (vals.length - 1) + 13); // each symbol 11 modules, stop 13
  assert.throws(() => code128Values(''));
});

test('auto barcodes skip numbers whose 12-digit body an imported code uses', () => {
  const imported = legacy.map(p => p.barcode);
  // bodies of 628100 1000xx codes occupy seq 1..12 and 29, 30
  assert.equal(nextFreeSeq(1, imported), 13);
  assert.equal(nextFreeSeq(29, imported), 31);
  assert.equal(nextFreeSeq(31, imported), 31);
  assert.ok(!imported.includes(barcodeForSeq(31)) && isValidEan13(barcodeForSeq(31)));
});

test('English names travel into invoice lines only when set; sort puts imported products first', () => {
  const ps = [
    { id: 'a', barcode: barcodeForSeq(31), seq: 31, name: 'جديد', description: '', price: 2, userId: 'u' },
    { id: 'b', barcode: '6281001000128', seq: 0, legacy: true, importOrder: 1, name: 'ستيكر', description: '', nameEn: 'Sticker', price: 3.5, userId: 'u' },
  ] as CnProduct[];
  const lines = buildDeliveryLines(ps, { customerName: 'x', date: '2026-12-01', items: [{ productId: 'a', qty: 1 }, { productId: 'b', qty: 1 }] });
  assert.equal(lines[0].nameEn, undefined);
  assert.equal(lines[1].nameEn, 'Sticker');
  assert.deepEqual(enNames({ nameEn: '  ', descEn: ' d ' }), { descEn: 'd' });
  assert.deepEqual([...ps].sort((x, y) => productSortKey(x) - productSortKey(y)).map(p => p.id), ['b', 'a']);
});

test('guest store: English fields saved and edited; new barcode skips imported bodies', async () => {
  const storage = new MemoryStorage();
  storage.setItem('local_consignment_products', JSON.stringify([{ id: '6281001000012', barcode: '6281001000012', seq: 0, legacy: true, name: 'عيدكم سعيد', description: '', price: 20, userId: 'g' }]));
  const store = createLocalStore({ uid: 'g' }, storage as unknown as Storage);
  const p = await store.addProduct({ name: 'ستيكر', price: 3.5, nameEn: ' Sticker ', descEn: '' });
  assert.equal(p.barcode, barcodeForSeq(2)); // seq 1 body 628100100001 is taken by the imported code
  assert.equal(p.nameEn, 'Sticker');
  await store.updateProduct('6281001000012', { name: 'عيدكم سعيد', price: 20, nameEn: 'Happy Eid' });
  const all = JSON.parse(storage.getItem('local_consignment_products')!);
  assert.equal(all[0].nameEn, 'Happy Eid');
  assert.equal(all[0].legacy, true);
});
