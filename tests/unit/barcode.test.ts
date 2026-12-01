import { test } from 'node:test';
import assert from 'node:assert/strict';
import { barcodeForSeq, decodeEan13Modules, ean13CheckDigit, ean13Modules, ean13Svg, isValidEan13, seqFromBarcode, BARCODE_PREFIX } from '../../src/consignment/barcode.ts';

test('check digit matches published EAN-13 examples', () => {
  assert.equal(ean13CheckDigit('400638133393'), 1); // 4006381333931
  assert.equal(ean13CheckDigit('590123412345'), 7); // 5901234123457
  assert.equal(ean13CheckDigit('978020137962'), 4); // 9780201379624
  assert.ok(isValidEan13('4006381333931'));
  assert.ok(!isValidEan13('4006381333932'));
  assert.ok(!isValidEan13('628100100001'));
});

test('sequential barcodes: 13 digits, 628100 prefix, valid check digit, unique, in order', () => {
  const seen = new Set<string>();
  let prev = '';
  for (let seq = 1; seq <= 20000; seq++) {
    const code = barcodeForSeq(seq);
    assert.equal(code.length, 13);
    assert.ok(code.startsWith(BARCODE_PREFIX));
    assert.ok(isValidEan13(code), code);
    assert.ok(!seen.has(code), `duplicate ${code}`);
    assert.ok(code.slice(0, 12) > prev.slice(0, 12));
    assert.equal(seqFromBarcode(code), seq);
    seen.add(code);
    prev = code;
  }
  assert.equal(barcodeForSeq(1), '6281001000013');
});

test('out-of-range sequences are rejected', () => {
  assert.throws(() => barcodeForSeq(0));
  assert.throws(() => barcodeForSeq(1.5));
  assert.throws(() => barcodeForSeq(900000));
});

test('bars decode back to the same digits (95 modules, guards in place)', () => {
  for (const code of [barcodeForSeq(1), barcodeForSeq(12), barcodeForSeq(777), '4006381333931', '5901234123457']) {
    const m = ean13Modules(code);
    assert.equal(m.length, 95);
    assert.equal(decodeEan13Modules(m), code);
  }
  assert.throws(() => ean13Modules('6281001000010'));
});

test('svg contains bars and the digits', () => {
  const svg = ean13Svg(barcodeForSeq(5));
  assert.match(svg, /^<svg /);
  assert.ok((svg.match(/<rect /g) || []).length > 20);
  assert.ok(svg.includes(barcodeForSeq(5).slice(1, 7)));
});
