export class MemoryStorage {
  private m = new Map<string, string>();
  get length() { return this.m.size; }
  clear() { this.m.clear(); }
  getItem(k: string) { return this.m.has(k) ? this.m.get(k)! : null; }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
  removeItem(k: string) { this.m.delete(k); }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
  keys() { return [...this.m.keys()]; }
}

/** The user's sample invoice: 233 pieces, 1,868.00 SAR. */
export const SAMPLE_PRODUCTS = [
  { name: 'ستيكر A5', description: 'ستيكر مطبوع', price: 3.5, qty: 90 },
  { name: 'تعليقة باب', description: 'خشب', price: 15, qty: 22 },
  { name: 'فاصل كتب', description: 'أكريليك', price: 5, qty: 49 },
  { name: 'سورة', description: 'لوحة آيات', price: 30, qty: 2 },
  { name: 'كروت عيدية', description: 'كرت مع ظرف', price: 6, qty: 50 },
  { name: 'لوحة خشبية 10 سم', description: 'حفر ليزر', price: 30.9, qty: 20 },
];
