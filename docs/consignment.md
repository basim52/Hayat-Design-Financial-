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
