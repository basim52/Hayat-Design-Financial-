# فواتير التصريف (Consignment invoices)

قسم مستقل داخل النظام المالي لبيع منتجات **حياة ديزاين** بالتصريف لمكتبة (الافتراضي: «مكتبة الحياة»، ويمكن كتابة أي عميل آخر).

## ماذا يفعل
- **المنتجات والباركود**: كل منتج يُضاف يأخذ باركود EAN-13 متسلسلاً تلقائياً (`628100` + رقم تسلسلي + رقم تحقق صحيح)، مثل `6281001000013` ثم `6281001000020`… الرقم لا يتكرر ولا يُعاد استخدامه حتى لو حُذف المنتج. طباعة ملصقات باركود لمنتجات مختارة (مع خيار «الجميع»).
- **التصريف**: فاتورة تسليم (`DLV-0001`) بالمنتجات التي وُضعت عند المكتبة.
- **فاتورة مبيعات** (`SAL-0001`) بعدد ما بيع من كل منتج، و**فاتورة مرتجع** (`RET-0001`) بما لم يُبع (تُعبّأ تلقائياً بالمتبقي). لا يمكن أن يتجاوز المباع + المرجع الكمية المسلّمة في أي سطر، ويظهر المتبقي دائماً.
- **حسابات وتقارير خاصة بالقسم**: المسلَّم / المباع (المستحق) / المرتجع / المتبقي بالكمية والمبلغ، حسب التصريف وحسب المنتج، مع فلتر العميل («الجميع») والتاريخ.
- **تصدير**: طباعة A4 (أو حفظ PDF من نافذة الطباعة)، تحميل PDF، ومشاركة PDF من الجوال.

شكل الفاتورة مطابق لنموذج العميل: شعار «حياة» في الأعلى، جدول من اليمين لليسار بترويسة تركوازية، الأعمدة: اسم المنتج | الوصف | باركود | سعر البيع | العدد | الإجمالي | المباع | المرجع، صفوف بيضاء وبنفسجية فاتحة، وسطر «الإجمالي الكلي».

## الفصل عن بقية النظام
- مجموعات Firestore خاصة: `consignmentProducts`, `consignments`, `consignmentInvoices`, `consignmentCounters`.
- في الوضع التجريبي: مفاتيح محلية تبدأ بـ `local_consignment_`.
- القسم لا يقرأ ولا يكتب المبيعات أو المصاريف أو الفواتير أو التقارير الحالية، ولا يظهر في لوحة التحكم أو التقارير العامة. (اختبار `tests/unit/separation.test.ts` يتحقق من ذلك.)

## قواعد Firestore (تحتاج موافقة قبل النشر)
أضيف القسم 5 إلى `firestore.rules`: نفس الحسابين فقط، العدادات تتقدم بواحد فقط ولا تُحذف، المنتج لا يُكتب إلا مع أخذ الرقم التالي في نفس العملية، الكميات لا تتغير إلا مع فاتورة جديدة، والفواتير لا تُعدّل وتُحذف فقط مع تصريفها. القواعد الحالية للأقسام الأخرى لم تتغير.
**بدون نشر هذه القواعد** سيظهر في القسم تنبيه «القواعد لم تُنشر بعد» ولن يحفظ شيئاً للحسابات الحقيقية (الوضع التجريبي يعمل).

## الاختبارات
```bash
npm run lint          # TypeScript
npm test              # منطق الباركود والكميات والتقارير والفصل (node --test)
npm run test:rules    # القواعد + التخزين على محاكي Firestore (يحتاج Java)
npm run build && npx vite preview --port 4317 &
BASE_URL=http://127.0.0.1:4317/ npm run test:e2e   # Playwright: 1280x650, 1024x600, 800x1280, 390x844 + فحص الباركود بـ zbarimg
```
لقطات الشاشة وملفات PDF المطبوعة في `docs/screenshots/consignment/`.

## سحب / مرتجع مستقل (Standalone withdrawal)

- The «سحب / مرتجع مستقل» button in the section header issues a withdrawal document **not tied to any delivery invoice**. It is for goods that were at the customer before the system existed.
- The customer defaults to «مكتبة الحياة». You can pick existing section products (with «الجميع») or add a new product on the spot; a new product gets the next sequential EAN-13 barcode as usual.
- Numbers: `WDR-0001`, `WDR-0002`, … from their own counter `consignmentCounters/withdraw`. Numbers are never reused, even after a delete.
- Storage: `consignmentInvoices` with `type: 'withdraw'` and `consignmentId: ''`.
- Withdrawals are not capped by any delivery and do not change any consignment's delivered/sold/returned/remaining figures.
- Reports show them on their own: the «السحب المستقل» card, a per-document table and a per-product table.
- The per-consignment «فاتورة مرتجع» button is unchanged.
- Firestore rules additions (emulator-tested; need a separate deploy after approval):
  - `withdraw` is added to the allowed counter names;
  - invoice create gets a second branch: `type == 'withdraw'` + takes the next `withdraw` counter value + `consignmentId == ''` + non-empty `lines` (≤ 400) + non-empty `customerName`;
  - invoice delete is allowed for `type == 'withdraw'`; other invoices still go only together with their consignment.

## Imported products (existing barcodes) and the English print-out

**Imported products.**
- The 16 products from the old invoice were imported on 2026-12-01 at 11:27 Riyadh time with their printed barcodes, by `scripts/consignment-import/import.mjs` from `legacy-products.json`.
- Each one is stored in `consignmentProducts/{barcode}` with `legacy: true`, `seq: 0`, `importOrder` and `source: 'import:invoice-image'`. They are listed first, in invoice order, with a «باركود مستورد» badge.
- 15 of them fail the EAN-13 check digit, so they are drawn as **CODE128**, which keeps the printed digits exactly. `6283344556677` is a valid EAN-13. Both kinds decode with zbarimg.
- `consignmentCounters/barcode` was raised to **30**. Auto barcodes also skip any number whose 12-digit body is already used by an existing code (`nextFreeSeq`), so the next auto barcode is `6281001000310`.

**Running the import.**
- It is idempotent: it only creates missing docs and never lowers the counter.
- On the emulator: `node scripts/consignment-import/import.mjs --emulator`. This is covered by `tests/emulator/legacy.test.ts`.
- Live: `--live --uid <owner uid>`. It uses the signed-in firebase CLI account and touches no other collection.
- No rules change is needed. Clients still cannot create a product with a hand-typed barcode. Editing an imported product, including its English fields, works under the deployed rules.

**English print-out.**
- Data stays in Arabic. Each product has optional `nameEn` / `descEn` fields, under «الاسم بالإنجليزي» in the product form.
- Every preview (invoices, withdrawals, report, labels) has a «عربي / English» switch, and the choice is remembered. English output is LTR with English labels and «SAR 1,234.00».
- Product names come from `nameEn`, falling back to the Arabic name.
- «مكتبة الحياة» prints as «Al Hayat Library» and «حياة ديزاين» as «Hayat Design».

## Header «فاتورة مبيعات» shortcut

- A green «فاتورة مبيعات» button sits next to «تصريف جديد» and «سحب / مرتجع مستقل» in the section header. On phones the buttons sit in a two-column grid, with the withdrawal button full width.
- If exactly one consignment is open, the button goes straight to its sold-invoice form.
- If several are open, it shows a picker. The default choice is the most recent consignment for مكتبة الحياة, or the most recent overall when مكتبة الحياة has none.
- If none is open, a message points to «تصريف جديد». When there are no products yet, it points to adding products first.
- The per-consignment «فاتورة مبيعات» button is unchanged. No data or rules changes.
