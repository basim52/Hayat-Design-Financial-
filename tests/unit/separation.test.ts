import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { CN_COLLECTIONS, CN_LOCAL_KEYS } from '../../src/consignment/store.ts';

const root = new URL('../../', import.meta.url).pathname;
const EXISTING_COLLECTIONS = ['budgets', 'expenses', 'revenues', 'wastes', 'waste', 'invoices', 'users'];
const EXISTING_LOCAL = ['local_budgets', 'local_expenses', 'local_revenues', 'local_wastes', 'local_invoices', 'hayat_finance_settings'];

test('section uses its own collection names and local keys', () => {
  for (const c of Object.values(CN_COLLECTIONS)) assert.ok(!EXISTING_COLLECTIONS.includes(c), c);
  for (const k of Object.values(CN_LOCAL_KEYS)) { assert.ok(!EXISTING_LOCAL.includes(k)); assert.ok(k.startsWith('local_consignment_')); }
});

test('section source never names another section collection or local key, nor imports its data', () => {
  const dir = join(root, 'src/consignment');
  for (const f of readdirSync(dir)) {
    const src = readFileSync(join(dir, f), 'utf8');
    for (const c of EXISTING_COLLECTIONS) assert.ok(!new RegExp(`['"\`]${c}['"\`]`).test(src), `${f} mentions '${c}'`);
    for (const k of EXISTING_LOCAL) assert.ok(!src.includes(k), `${f} mentions ${k}`);
    assert.ok(!/from ['"]\.\.\/types['"]/.test(src), `${f} imports the shared ledger types`);
  }
});

test('existing reports and invoices code does not read consignment data', () => {
  for (const f of ['src/components/ReportsView.tsx', 'src/components/InvoicesView.tsx']) {
    const src = readFileSync(join(root, f), 'utf8');
    assert.ok(!/consignment/i.test(src), f);
  }
  const app = readFileSync(join(root, 'src/App.tsx'), 'utf8');
  // App only mounts the lazy section; it does not subscribe to its collections.
  for (const c of Object.values(CN_COLLECTIONS)) assert.ok(!app.includes(`'${c}'`), c);
});
