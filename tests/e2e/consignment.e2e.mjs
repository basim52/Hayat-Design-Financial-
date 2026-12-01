// End-to-end check of «فواتير التصريف» in guest (local) mode on tablet landscape, tablet portrait and phone.
// Usage: BASE_URL=http://127.0.0.1:4317 OUT=/abs/dir node consignment.e2e.mjs   (needs a built `vite preview`)
import { chromium } from 'playwright-core';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { mkdirSync, existsSync } from 'node:fs';
import assert from 'node:assert/strict';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:4317/';
const OUT = process.env.OUT || new URL('./out/', import.meta.url).pathname;
const CHROME = process.env.CHROME || '/usr/bin/google-chrome';
mkdirSync(OUT, { recursive: true });

const PRODUCTS = [
  ['ستيكر A5', 'ستيكر مطبوع', '3.5', 90], ['تعليقة باب', 'خشب', '15', 22], ['فاصل كتب', 'أكريليك', '5', 49],
  ['سورة', 'لوحة آيات', '30', 2], ['كروت عيدية', 'كرت مع ظرف', '6', 50], ['لوحة خشبية 10 سم', 'حفر ليزر', '30.9', 20],
];
const VIEWPORTS = [
  { name: 'tablet-landscape-1280x650', width: 1280, height: 650, twoCol: true },
  { name: 'tablet-landscape-1024x600', width: 1024, height: 600, twoCol: true },
  { name: 'tablet-portrait-800x1280', width: 800, height: 1280, twoCol: false },
  { name: 'phone-390x844', width: 390, height: 844, twoCol: false, mobile: true },
];
const results = [];
const check = async (name, fn) => {
  try { await fn(); results.push(['PASS', name]); } catch (e) { results.push(['FAIL', name, e.message.split('\n')[0]]); }
};

async function enterSection(page, vp) {
  await page.goto(BASE);
  await page.getByText('تجربة لوحة التحكم').click();
  await page.waitForSelector('main');
  const nav = vp.mobile ? page.locator('nav.fixed').getByText('التصريف', { exact: true }) : page.locator('aside').getByText('فواتير التصريف');
  await nav.click();
  await page.waitForSelector('[data-testid="consignment-section"]');
}

async function visibleInViewport(page, sel) {
  const box = await page.locator(sel).first().boundingBox();
  const vh = page.viewportSize().height; const vw = page.viewportSize().width;
  assert.ok(box, `${sel} not rendered`);
  assert.ok(box.y >= 0 && box.y + box.height <= vh + 1 && box.x >= 0 && box.x + box.width <= vw + 1, `${sel} outside viewport ${JSON.stringify(box)}`);
}

async function noPageOverflow(page) {
  const { sw, iw } = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
  assert.ok(sw <= iw + 1, `page scrolls sideways: ${sw} > ${iw}`);
}

/** Clicks «طباعة / PDF» (window.print stubbed) and saves what Chrome prints with the A4 print CSS. */
async function printToPdf(page, name) {
  await page.evaluate(() => { window.print = () => {}; });
  await page.getByTestId('cn-print').click();
  await page.waitForTimeout(300);
  await page.emulateMedia({ media: 'print' });
  await page.pdf({ path: `${OUT}/${name}.pdf`, format: 'A4', printBackground: true, margin: { top: '10mm', bottom: '10mm', left: '10mm', right: '10mm' } });
  await page.emulateMedia({ media: 'screen' });
  await page.evaluate(() => document.body.classList.remove('cn-printing'));
  execFileSync('pdftoppm', ['-png', '-r', '110', '-f', '1', '-l', '1', '-singlefile', `${OUT}/${name}.pdf`, `${OUT}/${name}`]);
}

const browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox', '--font-render-hinting=none'] });
let seededStorage = null;

for (const vp of VIEWPORTS) {
  const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: vp.mobile ? 2 : 1, hasTouch: !!vp.mobile, isMobile: !!vp.mobile, acceptDownloads: true, locale: 'ar-SA' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  if (seededStorage) await ctx.addInitScript(s => { if (!localStorage.getItem('__seeded')) { for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v); localStorage.setItem('__seeded', '1'); } }, seededStorage);
  await enterSection(page, vp);
  const shot = (n, opts = {}) => page.screenshot({ path: `${OUT}/${vp.name}-${n}.png`, ...opts });

  /** Header buttons: all visible on screen at the top of the page, no sideways scroll. */
  async function headerButtonsVisible(page) {
    await page.evaluate(() => { window.scrollTo(0, 0); document.querySelectorAll('*').forEach(e => { if (e.scrollTop) e.scrollTop = 0; }); });
    for (const b of ['cn-new-btn', 'cn-quick-sold-btn', 'cn-withdraw-btn']) await visibleInViewport(page, `[data-testid="${b}"]`);
    await noPageOverflow(page);
  }

  if (!seededStorage) {
    const otherBefore = await page.evaluate(() => Object.fromEntries(['local_revenues', 'local_expenses', 'local_budgets', 'local_wastes', 'local_invoices'].map(k => [k, localStorage.getItem(k)])));
    await shot('01-empty');
    await check(`${vp.name}: header «فاتورة مبيعات» with no open consignment points to «تصريف جديد»`, async () => {
      await headerButtonsVisible(page);
      await page.getByTestId('cn-quick-sold-btn').click();
      await page.getByText('لا يوجد تصريف مفتوح').waitFor();
      await page.getByRole('button', { name: 'إضافة منتجات', exact: true }).last().waitFor();
      await shot('01b-sold-no-consignment');
      await page.getByRole('button', { name: 'إغلاق', exact: true }).last().click();
      await page.getByText('لا يوجد تصريف مفتوح').waitFor({ state: 'detached' });
    });

    await check(`${vp.name}: add 6 products, each gets the next EAN-13 barcode`, async () => {
      await page.getByTestId('cn-tab-products').click();
      for (const [n, d, p] of PRODUCTS) {
        await page.getByTestId('cn-p-name').fill(n);
        await page.getByTestId('cn-p-desc').fill(d);
        await page.getByTestId('cn-p-price').fill(p);
        await page.getByTestId('cn-p-submit').click();
        await page.getByTestId('cn-product-row').filter({ hasText: n }).waitFor();
      }
      const codes = await page.locator('[data-testid="cn-product-row"] img[data-barcode]').evaluateAll(els => els.map(e => e.getAttribute('data-barcode')));
      assert.deepEqual(codes, ['6281001000013', '6281001000020', '6281001000037', '6281001000044', '6281001000051', '6281001000068']);
    });
    await page.waitForTimeout(3800); // let the toast fade
    await shot('02-products-barcodes', { fullPage: true });

    await check(`${vp.name}: labels print preview with «الجميع»`, async () => {
      await page.getByTestId('cn-labels-all').check();
      await page.getByTestId('cn-print-labels').click();
      await page.getByTestId('cn-labels-doc').first().waitFor();
      await page.waitForTimeout(300);
      await printToPdf(page, 'printed-barcode-labels');
      await page.getByLabel('إغلاق').click();
    });

    await check(`${vp.name}: delivery invoice via «الجميع» = 233 pieces / 1,868.00 ر.س`, async () => {
      await page.getByTestId('cn-tab-consignments').click();
      await page.getByTestId('cn-new-btn').click();
      await page.getByTestId('cn-new-all').check();
      const qtys = page.getByTestId('cn-new-qty');
      for (let i = 0; i < PRODUCTS.length; i++) await qtys.nth(i).fill(String(PRODUCTS[i][3]));
      assert.equal(await page.getByTestId('cn-new-customer').inputValue(), 'مكتبة الحياة');
      assert.equal(await page.getByTestId('cn-new-total-qty').innerText(), '233');
      await shot('03-new-consignment');
      await visibleInViewport(page, '[data-testid="cn-new-submit"]');
      await page.getByTestId('cn-new-submit').click();
      const doc = page.locator('[data-testid="cn-preview"] [data-testid="cn-invoice-delivery"]');
      await doc.waitFor();
      assert.equal(await doc.getByTestId('cn-total-count').innerText(), '233');
      assert.equal(await doc.getByTestId('cn-total-amount').innerText(), '1,868.00 ر.س');
      await visibleInViewport(page, '[data-testid="cn-print"]');
      await visibleInViewport(page, '[data-testid="cn-share"]');
      await page.waitForTimeout(300);
      await shot('04-delivery-invoice-modal');
    });

    await check(`${vp.name}: print uses A4 print CSS → PDF`, async () => {
      await printToPdf(page, 'printed-delivery-invoice');
      const text = execFileSync('pdftotext', [`${OUT}/printed-delivery-invoice.pdf`, '-']).toString();
      assert.ok(text.includes('DLV-0001'), 'invoice number missing in printed PDF');
      assert.ok(text.includes('1,868.00'), 'total missing in printed PDF');
      const pages = Number(/Pages:\s+(\d+)/.exec(execFileSync('pdfinfo', [`${OUT}/printed-delivery-invoice.pdf`]).toString())[1]);
      assert.equal(pages, 1, 'printed invoice should be a single A4 page');
    });

    await check(`${vp.name}: «تحميل PDF» downloads a PDF`, async () => {
      const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), page.getByTestId('cn-download-pdf').click()]);
      await dl.saveAs(`${OUT}/downloaded-delivery-invoice.pdf`);
      execFileSync('pdftoppm', ['-png', '-r', '110', '-f', '1', '-l', '1', `${OUT}/downloaded-delivery-invoice.pdf`, `${OUT}/downloaded-delivery-invoice`]);
      assert.ok(existsSync(`${OUT}/downloaded-delivery-invoice-1.png`));
      await page.getByLabel('إغلاق').click();
    });

    await check(`${vp.name}: landscape two columns (list + detail side by side)`, async () => {
      const a = await page.getByTestId('cn-list').boundingBox();
      const b = await page.getByTestId('cn-detail').boundingBox();
      assert.ok(a && b && Math.abs(a.y - b.y) < 40 && (a.x > b.x + b.width - 5 || b.x > a.x + a.width - 5), `${JSON.stringify(a)} ${JSON.stringify(b)}`);
    });

    await check(`${vp.name}: header «فاتورة مبيعات» opens the sold form directly when one consignment is open`, async () => {
      await headerButtonsVisible(page);
      await shot('05a-header-sold-button');
      await page.getByTestId('cn-quick-sold-btn').click();
      await page.getByTestId('cn-movement-modal').waitFor();
      assert.ok((await page.getByTestId('cn-movement-modal').innerText()).includes('فاتورة مبيعات · CN-0001'));
      await page.getByTestId('cn-movement-modal').getByLabel('إغلاق').click();
      await page.getByTestId('cn-movement-modal').waitFor({ state: 'detached' });
    });

    await check(`${vp.name}: sold invoice; over-limit blocked`, async () => {
      await page.getByTestId('cn-sold-btn').click();
      const q = page.getByTestId('cn-move-qty');
      await q.nth(0).fill('91');
      await page.getByTestId('cn-move-error').waitFor();
      assert.ok(await page.getByTestId('cn-move-submit').isDisabled());
      await q.nth(0).fill('70'); await q.nth(1).fill('20'); await q.nth(2).fill('40'); await q.nth(4).fill('35'); await q.nth(5).fill('12');
      await shot('05-sold-form');
      await visibleInViewport(page, '[data-testid="cn-move-submit"]');
      await page.getByTestId('cn-move-submit').click();
      const doc = page.locator('[data-testid="cn-preview"] [data-testid="cn-invoice-sold"]');
      await doc.waitFor();
      // 70*3.5 + 20*15 + 40*5 + 35*6 + 12*30.9 = 245 + 300 + 200 + 210 + 370.8
      assert.equal(await doc.getByTestId('cn-total-amount').innerText(), '1,325.80 ر.س');
      await page.waitForTimeout(300);
      await shot('05b-sold-invoice-modal');
      await printToPdf(page, 'printed-sold-invoice');
      await page.getByLabel('إغلاق').click();
    });

    await check(`${vp.name}: return invoice prefilled with unsold remainder`, async () => {
      await page.getByTestId('cn-return-btn').click();
      const vals = await page.getByTestId('cn-move-qty').evaluateAll(els => els.map(e => e.value));
      assert.deepEqual(vals, ['20', '2', '9', '2', '15', '8']);
      await page.getByTestId('cn-move-submit').click();
      const doc = page.locator('[data-testid="cn-preview"] [data-testid="cn-invoice-return"]');
      await doc.waitFor();
      assert.equal(await doc.getByTestId('cn-total-amount').innerText(), '542.20 ر.س');
      await page.waitForTimeout(300);
      await shot('05c-return-invoice-modal');
      await printToPdf(page, 'printed-return-invoice');
      await page.getByLabel('إغلاق').click();
      const rem = await page.getByTestId('cn-line-remaining').allInnerTexts();
      assert.deepEqual(rem, ['0', '0', '0', '0', '0', '0']);
      assert.ok(await page.getByTestId('cn-sold-btn').isDisabled());
    });
    await shot('06-consignment-detail');

    await check(`${vp.name}: standalone «سحب / مرتجع مستقل» with a product added on the spot`, async () => {
      await page.getByTestId('cn-withdraw-btn').click();
      await page.getByTestId('cn-withdraw-modal').waitFor();
      assert.equal(await page.getByTestId('cn-withdraw-customer').inputValue(), 'مكتبة الحياة');
      await page.getByTestId('cn-withdraw-addproduct').click();
      await page.getByTestId('cn-wnp-name').fill('لوحة قديمة');
      await page.getByTestId('cn-wnp-desc').fill('كانت عند المكتبة قبل النظام');
      await page.getByTestId('cn-wnp-price').fill('45');
      await page.getByTestId('cn-wnp-add').click();
      await page.getByTestId('cn-withdraw-row').filter({ hasText: '6281001000075' }).waitFor();
      const rows = page.getByTestId('cn-withdraw-row');
      const newRow = rows.filter({ hasText: 'لوحة قديمة' });
      assert.equal(await newRow.getByTestId('cn-withdraw-qty').inputValue(), '1');
      await newRow.getByTestId('cn-withdraw-qty').fill('4');
      const sticker = rows.filter({ hasText: 'ستيكر A5' });
      await sticker.locator('input[type=checkbox]').check();
      await sticker.getByTestId('cn-withdraw-qty').fill('10'); // not capped by any delivery
      assert.equal(await page.getByTestId('cn-withdraw-total-qty').innerText(), '14');
      await page.waitForTimeout(3800);
      await shot('06b-withdraw-modal');
      await visibleInViewport(page, '[data-testid="cn-withdraw-submit"]');
      await page.getByTestId('cn-withdraw-submit').click();
      const doc = page.locator('[data-testid="cn-preview"] [data-testid="cn-invoice-withdraw"]');
      await doc.waitFor();
      assert.equal(await doc.getByTestId('cn-total-amount').innerText(), '215.00 ر.س');
      assert.equal(await doc.getByTestId('cn-total-count').innerText(), '14');
      assert.ok((await page.getByTestId('cn-preview-modal').innerText()).includes('WDR-0001'));
      await page.waitForTimeout(300);
      await shot('06c-withdraw-invoice-modal');
      await printToPdf(page, 'printed-withdraw-invoice');
      await page.getByLabel('إغلاق').click();
      await page.getByTestId('cn-withdraw-list').waitFor();
      assert.equal(await page.getByTestId('cn-total-standalone').first().innerText(), '215.00 ر.س');
      // the consignment itself is untouched by the standalone withdrawal
      assert.equal(await page.getByTestId('cn-total-delivered').first().innerText(), '1,868.00 ر.س');
      await shot('06d-withdraw-list', { fullPage: true });
    });

    await check(`${vp.name}: section totals and reports`, async () => {
      assert.equal(await page.getByTestId('cn-total-delivered').first().innerText(), '1,868.00 ر.س');
      assert.equal(await page.getByTestId('cn-total-sold').first().innerText(), '1,325.80 ر.س');
      assert.equal(await page.getByTestId('cn-total-returned').first().innerText(), '542.20 ر.س');
      assert.equal(await page.getByTestId('cn-total-remaining').first().innerText(), '0.00 ر.س');
      await page.getByTestId('cn-tab-reports').click();
      await page.getByTestId('cn-report-by-product').waitFor();
      assert.equal(await page.getByTestId('cn-report-withdraw-total').innerText(), '215.00 ر.س');
      const opts = await page.getByTestId('cn-report-customer').locator('option').allInnerTexts();
      assert.equal(opts[0], 'الجميع');
      await shot('07-reports', { fullPage: true });
      await page.getByTestId('cn-report-print').click();
      await page.getByTestId('cn-report-doc').first().waitFor();
      await page.waitForTimeout(300);
      await printToPdf(page, 'printed-report');
      await page.getByLabel('إغلاق').click();
    });

    await check(`${vp.name}: other sections' data untouched`, async () => {
      const after = await page.evaluate(() => Object.fromEntries(['local_revenues', 'local_expenses', 'local_budgets', 'local_wastes', 'local_invoices'].map(k => [k, localStorage.getItem(k)])));
      assert.deepEqual(after, otherBefore);
      // and the existing sections still render
      await page.locator('aside').getByText('الفواتير', { exact: true }).click();
      await page.getByText('جاري تحميل الفواتير').waitFor({ state: 'detached' }).catch(() => {});
      await page.locator('aside').getByText('التقارير', { exact: true }).click();
      await page.waitForTimeout(500);
      await page.locator('aside').getByText('فواتير التصريف').click();
    });

    await check(`${vp.name}: imported products (existing barcodes) + English invoice & report`, async () => {
      const legacy = JSON.parse(readFileSync(new URL('../../scripts/consignment-import/legacy-products.json', import.meta.url), 'utf8'));
      await page.evaluate(list => {
        const ps = JSON.parse(localStorage.getItem('local_consignment_products') || '[]');
        for (const p of list) ps.push({ id: p.barcode, barcode: p.barcode, seq: 0, legacy: true, importOrder: p.order, name: p.name, description: p.description, nameEn: p.nameEn, descEn: p.descEn, price: p.price, userId: 'local-guest', createdAt: { seconds: 0, nanoseconds: 0 } });
        localStorage.setItem('local_consignment_products', JSON.stringify(ps));
        window.dispatchEvent(new Event('consignmentLocalChanged'));
      }, legacy);
      await page.getByTestId('cn-tab-products').click();
      assert.equal(await page.getByTestId('cn-product-row').count(), 23);
      assert.equal(await page.getByTestId('cn-legacy-badge').count(), 16);
      assert.equal(await page.getByTestId('cn-product-row').first().locator('img[data-barcode]').getAttribute('data-barcode'), '6281001000128');
      await page.evaluate(() => window.scrollTo(0, 0));
      await shot('11-products-imported', { fullPage: true });
      // a new product added now skips every body used by an imported code
      await page.getByTestId('cn-p-name').fill('منتج بعد الاستيراد');
      await page.getByTestId('cn-p-price').fill('9');
      await page.getByTestId('cn-p-en-toggle').click();
      await page.getByTestId('cn-p-name-en').fill('After-import item');
      await page.getByTestId('cn-product-form').locator('button[type=submit]').click();
      await page.locator('[data-testid="cn-product-row"] img[data-barcode="6281001000136"]').waitFor({ timeout: 8000 }); // seq 13: bodies 1..12 are taken by imported codes
      // withdrawal with imported products, printed in English
      await page.getByTestId('cn-tab-consignments').click();
      await page.getByTestId('cn-withdraw-btn').click();
      for (const [code, q] of [['6281001000128', '2'], ['6283344556677', '2'], ['6281100123456', '1']]) {
        const row = page.getByTestId('cn-withdraw-row').filter({ hasText: code });
        await row.locator('input[type=checkbox]').check();
        await row.getByTestId('cn-withdraw-qty').fill(q);
      }
      await page.getByTestId('cn-withdraw-submit').click();
      const doc = page.locator('[data-testid="cn-preview"] [data-testid="cn-invoice-withdraw"]');
      await doc.waitFor();
      await page.getByTestId('cn-lang-en').click();
      await page.locator('[data-testid="cn-preview"] [data-lang="en"]').waitFor();
      assert.equal(await doc.getAttribute('dir'), 'ltr');
      assert.equal(await doc.getByTestId('cn-doc-title').innerText(), 'Standalone Withdrawal / Return');
      const txt = await doc.innerText();
      for (const w of ['Product', 'Description', 'Barcode', 'Price', 'Qty', 'Total', 'Sold', 'Returned', 'Grand total', 'Sticker', 'Soft & Sweet Freshon', 'Quran Bookmark', 'Al Hayat Library', 'WDR-0002']) assert.ok(txt.includes(w), `missing ${w}`);
      assert.equal(await doc.getByTestId('cn-total-amount').innerText(), 'SAR 48.00'); // 2×3.5 + 2×18 + 1×5
      await page.waitForTimeout(300);
      await shot('12-invoice-english');
      await printToPdf(page, 'printed-invoice-english');
      await page.getByTestId('cn-lang-ar').click();
      assert.equal(await doc.getByTestId('cn-total-amount').innerText(), '48.00 ر.س');
      assert.equal(await doc.getAttribute('dir'), 'rtl');
      await page.getByLabel('إغلاق').click();
      // English report
      await page.getByTestId('cn-tab-reports').click();
      await page.getByTestId('cn-report-print').click();
      await page.getByTestId('cn-lang-en').click();
      const rep = page.locator('[data-testid="cn-preview"] [data-testid="cn-report-doc"]');
      await page.locator('[data-testid="cn-preview"] [data-testid="cn-report-doc"][data-lang="en"]').waitFor();
      const rt = await rep.innerText();
      for (const w of ['Consignment Report', 'By consignment', 'By product', 'Standalone withdrawals', 'SAR 1,868.00']) assert.ok(rt.includes(w), `report missing ${w}`);
      await printToPdf(page, 'printed-report-english');
      await page.getByTestId('cn-lang-ar').click();
      await page.getByLabel('إغلاق').click();
      await page.getByTestId('cn-tab-consignments').click();
    });

    await check(`${vp.name}: «تعديل» an existing delivery and sold invoice in place (same number, totals recomputed)`, async () => {
      await page.getByTestId('cn-tab-consignments').click();
      await page.getByTestId('cn-list-item').filter({ hasText: 'CN-0001' }).click();
      await page.getByTestId('cn-edit-delivery').waitFor();
      await page.getByTestId('cn-edit-delivery').evaluate(e => e.scrollIntoView({ block: 'center' }));
      await shot('14-edit-buttons');
      await page.getByTestId('cn-edit-delivery').click();
      await page.getByTestId('cn-edit-modal').waitFor();
      const q0 = page.getByTestId('cn-edit-qty').first();
      await q0.fill('0'); // sticker has sold/returned pieces → blocked
      await page.getByTestId('cn-edit-error').waitFor();
      assert.ok(await page.getByTestId('cn-edit-save').isDisabled());
      await q0.fill('95');
      await page.getByTestId('cn-edit-error').waitFor({ state: 'detached' });
      assert.equal(await page.getByTestId('cn-edit-total').innerText(), '238 قطعة · 1,885.50 ر.س');
      await visibleInViewport(page, '[data-testid="cn-edit-save"]');
      await shot('15-edit-delivery-modal');
      await page.getByTestId('cn-edit-save').click();
      const d = page.locator('[data-testid="cn-preview"] [data-testid="cn-invoice-delivery"]');
      await d.waitFor();
      assert.equal(await d.getByTestId('cn-total-amount').innerText(), '1,885.50 ر.س');
      assert.ok((await page.getByTestId('cn-preview-modal').innerText()).includes('DLV-0001'));
      await page.getByTestId('cn-preview-modal').getByLabel('إغلاق').click();
      assert.equal(await page.getByTestId('cn-total-delivered').first().innerText(), '1,885.50 ر.س');
      // sold invoice: sell one fewer sticker
      await page.getByTestId('cn-edit-sold').click();
      const sq = page.getByTestId('cn-edit-qty').first();
      const before = Number(await sq.inputValue());
      await sq.fill(String(before - 1));
      await page.getByTestId('cn-edit-save').click();
      await page.locator('[data-testid="cn-preview"] [data-testid="cn-invoice-sold"]').waitFor();
      assert.ok((await page.getByTestId('cn-preview-modal').innerText()).includes('SAL-0001'));
      await page.getByTestId('cn-preview-modal').getByLabel('إغلاق').click();
      assert.equal(await page.getByTestId('cn-total-sold').first().innerText(), '1,322.30 ر.س');
      assert.equal(await page.getByTestId('cn-invoice-list').locator('li').count(), 3); // edited in place, no copies
      // edits are reversible: put both back, consignment closed again with the original totals
      await page.getByTestId('cn-edit-sold').click();
      await page.getByTestId('cn-edit-qty').first().fill(String(before));
      await page.getByTestId('cn-edit-save').click();
      await page.getByTestId('cn-preview-modal').getByLabel('إغلاق').click();
      await page.getByTestId('cn-edit-delivery').click();
      await page.getByTestId('cn-edit-qty').first().fill('90');
      await page.getByTestId('cn-edit-save').click();
      await page.getByTestId('cn-preview-modal').getByLabel('إغلاق').click();
      assert.equal(await page.getByTestId('cn-total-delivered').first().innerText(), '1,868.00 ر.س');
      assert.equal(await page.getByTestId('cn-total-sold').first().innerText(), '1,325.80 ر.س');
      assert.equal(await page.getByTestId('cn-total-remaining').first().innerText(), '0.00 ر.س');
    });

    seededStorage = await page.evaluate(() => Object.fromEntries(Object.keys(localStorage).filter(k => k.startsWith('local_')).map(k => [k, localStorage.getItem(k)])));
  } else {
    await check(`${vp.name}: section, products, invoice usable`, async () => {
      await noPageOverflow(page);
      await shot('01-section');
      if (vp.twoCol) {
        const a = await page.getByTestId('cn-list').boundingBox();
        const b = await page.getByTestId('cn-detail').boundingBox();
        assert.ok(a && b && Math.abs(a.y - b.y) < 40, 'not two columns');
      } else {
        await page.getByTestId('cn-list-item').first().click();
      }
      await page.getByTestId('cn-detail').waitFor();
      await shot('02-detail', { fullPage: true });
      await page.getByTestId('cn-view-sold').click();
      await page.locator('[data-testid="cn-preview"] [data-testid="cn-invoice-sold"]').waitFor();
      for (const b of ['cn-print', 'cn-download-pdf', 'cn-share']) await visibleInViewport(page, `[data-testid="${b}"]`);
      await page.waitForTimeout(300);
      await shot('03-invoice-modal');
      await page.getByLabel('إغلاق').click();
      if (!vp.twoCol) await page.getByText('كل التصريفات').click().catch(() => {});
      await page.getByTestId('cn-tab-products').click();
      await noPageOverflow(page);
      await shot('04-products', { fullPage: true });
      await page.getByTestId('cn-tab-reports').click();
      await noPageOverflow(page);
      await shot('05-reports', { fullPage: true });
      // standalone withdrawal button and modal usable
      await page.getByTestId('cn-tab-consignments').click();
      await page.evaluate(() => { window.scrollTo(0, 0); document.querySelectorAll('*').forEach(e => { if (e.scrollTop) e.scrollTop = 0; }); });
      await visibleInViewport(page, '[data-testid="cn-withdraw-btn"]');
      await shot('06b-withdraw-button');
      await page.getByTestId('cn-withdraw-btn').click();
      await page.getByTestId('cn-withdraw-all').check();
      await visibleInViewport(page, '[data-testid="cn-withdraw-submit"]');
      await shot('07-withdraw-modal');
      await page.getByLabel('إغلاق').click();
      if (!vp.twoCol) await page.getByText('كل التصريفات').click().catch(() => {});
      await page.getByTestId('cn-view-withdraw').first().click();
      await page.locator('[data-testid="cn-preview"] [data-testid="cn-invoice-withdraw"]').waitFor();
      for (const b of ['cn-print', 'cn-download-pdf', 'cn-share']) await visibleInViewport(page, `[data-testid="${b}"]`);
      await page.waitForTimeout(300);
      await shot('08-withdraw-invoice-modal');
      await page.getByTestId('cn-lang-en').click();
      await page.locator('[data-testid="cn-preview"] [data-lang="en"]').waitFor();
      assert.ok((await page.locator('[data-testid="cn-preview"]').innerText()).includes('Soft & Sweet Freshon'));
      for (const b of ['cn-lang-ar', 'cn-print', 'cn-download-pdf', 'cn-share']) await visibleInViewport(page, `[data-testid="${b}"]`);
      await page.waitForTimeout(300);
      await shot('09-invoice-english');
      await page.getByTestId('cn-lang-ar').click();
      await page.getByLabel('إغلاق').click();
      await page.getByTestId('cn-tab-products').click();
      assert.equal(await page.getByTestId('cn-legacy-badge').count(), 16);
      await noPageOverflow(page);
      for (const i of [0, 1]) { // product names readable, barcode inside its card
        const row = page.getByTestId('cn-product-row').nth(i);
        const [rb, nb, bb] = await Promise.all([row.boundingBox(), row.getByTestId('cn-product-name').boundingBox(), row.locator('img[data-barcode]').boundingBox()]);
        assert.ok(nb.width >= 60, `product name too narrow: ${nb.width}px`);
        assert.ok(bb.x >= rb.x - 1 && bb.x + bb.width <= rb.x + rb.width + 1, 'barcode overflows its card');
      }
      await shot('10-products-imported', { fullPage: true });
      // new consignment modal submit visible
      await page.getByTestId('cn-tab-consignments').click();
      await page.getByTestId('cn-new-btn').click();
      await page.getByTestId('cn-new-all').check();
      await visibleInViewport(page, '[data-testid="cn-new-submit"]');
      await shot('06-new-consignment');
      await page.getByTestId('cn-new-modal').getByLabel('إغلاق').click();
    });

    await check(`${vp.name}: «تعديل» button and edit modal usable`, async () => {
      await page.getByTestId('cn-tab-consignments').click();
      if (!vp.twoCol) await page.getByTestId('cn-list-item').filter({ hasText: 'CN-0001' }).click();
      await page.getByTestId('cn-edit-sold').evaluate(e => e.scrollIntoView({ block: 'center' }));
      await visibleInViewport(page, '[data-testid="cn-edit-sold"]');
      await noPageOverflow(page);
      await shot('14-edit-buttons');
      await page.getByTestId('cn-edit-sold').click();
      await page.getByTestId('cn-edit-modal').waitFor();
      await visibleInViewport(page, '[data-testid="cn-edit-save"]');
      await noPageOverflow(page);
      await page.waitForTimeout(200);
      await shot('15-edit-sold-modal');
      await page.getByTestId('cn-edit-modal').getByLabel('إغلاق').click();
      if (!vp.twoCol) await page.getByText('كل التصريفات').click().catch(() => {});
    });

    await check(`${vp.name}: header «فاتورة مبيعات» — closed consignment message, then picker defaults to مكتبة الحياة`, async () => {
      await headerButtonsVisible(page);
      await shot('11-header-buttons');
      // only CN-0001 exists and it is closed (all sold/returned)
      await page.getByTestId('cn-quick-sold-btn').click();
      await page.getByRole('button', { name: 'تصريف جديد', exact: true }).last().waitFor();
      await page.getByRole('button', { name: 'إغلاق', exact: true }).last().click();
      await page.getByText('لا يوجد تصريف مفتوح').waitFor({ state: 'detached' });
      // two more open consignments: an older one for مكتبة الحياة, a newer one for another customer
      await page.evaluate(() => {
        const cs = JSON.parse(localStorage.getItem('local_consignment_consignments'));
        const base = cs[0];
        const mk = (seq, customerName) => ({ ...base, id: `cn-e2e-${seq}`, seq, number: `CN-${String(seq).padStart(4, '0')}`, customerName, date: '2026-12-01', lines: base.lines.map(l => ({ ...l, sold: 0, returned: 0 })) });
        cs.push(mk(2, 'مكتبة الحياة'), mk(3, 'مكتبة أخرى'));
        localStorage.setItem('local_consignment_consignments', JSON.stringify(cs));
        window.dispatchEvent(new Event('consignmentLocalChanged'));
      });
      await page.getByTestId('cn-quick-sold-btn').click();
      await page.getByTestId('cn-pick-sold-modal').waitFor();
      assert.equal(await page.getByTestId('cn-pick-sold-row').count(), 2);
      const checked = page.getByTestId('cn-pick-sold-row').filter({ has: page.locator('input:checked') });
      assert.ok((await checked.innerText()).includes('CN-0002'), 'default should be the latest مكتبة الحياة consignment');
      await visibleInViewport(page, '[data-testid="cn-pick-sold-continue"]');
      await noPageOverflow(page);
      await shot('12-pick-consignment');
      await page.getByTestId('cn-pick-sold-continue').click();
      await page.getByTestId('cn-movement-modal').waitFor();
      assert.ok((await page.getByTestId('cn-movement-modal').innerText()).includes('فاتورة مبيعات · CN-0002'));
      await page.waitForTimeout(200);
      await shot('13-sold-form-from-header');
      await page.getByTestId('cn-movement-modal').getByLabel('إغلاق').click();
    });
  }
  await check(`${vp.name}: no page errors`, async () => assert.deepEqual(errors, []));
  await ctx.close();
}

await browser.close();

// Scannability: decode barcodes from the printed PDF and the label sheet with zbar.
await (async () => {
  await check('printed PDF barcodes decode with zbarimg', async () => {
    execFileSync('pdftoppm', ['-png', '-r', '300', '-f', '1', '-l', '1', '-singlefile', `${OUT}/printed-delivery-invoice.pdf`, `${OUT}/scan-300dpi`]);
    const out = execFileSync('zbarimg', ['--quiet', '-Sdisable', '-Sean13.enable', `${OUT}/scan-300dpi.png`]).toString();
    const codes = [...out.matchAll(/EAN-13:(\d{13})/g)].map(m => m[1]).sort();
    assert.deepEqual(codes, ['6281001000013', '6281001000020', '6281001000037', '6281001000044', '6281001000051', '6281001000068']);
  });
  await check('printed withdraw invoice barcodes decode with zbarimg', async () => {
    execFileSync('pdftoppm', ['-png', '-r', '300', '-f', '1', '-l', '1', '-singlefile', `${OUT}/printed-withdraw-invoice.pdf`, `${OUT}/scan-withdraw-300dpi`]);
    const out = execFileSync('zbarimg', ['--quiet', '-Sdisable', '-Sean13.enable', `${OUT}/scan-withdraw-300dpi.png`]).toString();
    assert.deepEqual([...out.matchAll(/EAN-13:(\d{13})/g)].map(m => m[1]).sort(), ['6281001000013', '6281001000075']);
  });
  await check('English printed invoice: imported CODE128 + EAN-13 barcodes decode with zbarimg', async () => {
    execFileSync('pdftoppm', ['-png', '-r', '300', '-f', '1', '-l', '1', '-singlefile', `${OUT}/printed-invoice-english.pdf`, `${OUT}/scan-english-300dpi`]);
    const out = execFileSync('zbarimg', ['--quiet', '-Sdisable', '-Sean13.enable', '-Scode128.enable', `${OUT}/scan-english-300dpi.png`]).toString();
    assert.deepEqual([...out.matchAll(/(EAN-13|CODE-128):(\d{13})/g)].map(m => `${m[1]}:${m[2]}`).sort(), ['CODE-128:6281001000128', 'CODE-128:6281100123456', 'EAN-13:6283344556677']);
  });
  await check('printed label sheet barcodes decode with zbarimg', async () => {
    execFileSync('pdftoppm', ['-png', '-r', '300', '-f', '1', '-l', '1', '-singlefile', `${OUT}/printed-barcode-labels.pdf`, `${OUT}/scan-labels-300dpi`]);
    const out = execFileSync('zbarimg', ['--quiet', '-Sdisable', '-Sean13.enable', `${OUT}/scan-labels-300dpi.png`]).toString();
    assert.equal([...out.matchAll(/EAN-13:(\d{13})/g)].length, 6);
  });
})();

for (const r of results) console.log(r.join('  '));
const failed = results.filter(r => r[0] === 'FAIL').length;
console.log(`\n${results.length - failed}/${results.length} passed. Output: ${OUT}`);
process.exit(failed ? 1 : 0);
