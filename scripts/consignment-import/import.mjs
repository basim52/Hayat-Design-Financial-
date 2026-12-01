#!/usr/bin/env node
/**
 * One-time, idempotent import of products that already carry printed barcodes (legacy) into the
 * consignment section. Writes consignmentProducts/{barcode} only when the doc does not exist, and
 * raises consignmentCounters/barcode so auto barcodes never share a 12-digit body with them.
 * Touches no other collection. Never prints credentials.
 *
 *   node import.mjs --emulator [--host 127.0.0.1:8085 --project demo-hayat]   (rules bypassed with "owner")
 *   node import.mjs --live --uid <owner uid> --email <owner email>            (signed-in firebase CLI account)
 *   add --dry-run to only report what would happen.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

const args = process.argv.slice(2);
const opt = k => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
const live = args.includes('--live');
const dry = args.includes('--dry-run');
const PROJECT = live ? 'gen-lang-client-0689175056' : opt('--project') || 'demo-hayat';
const DB = live ? 'ai-studio-39e4f53a-dbff-40ed-9131-c51a9416f657' : '(default)';
const BASE = `projects/${PROJECT}/databases/${DB}/documents`;
const uid = opt('--uid') || 'abu-uid';
const email = opt('--email') || 'basim5252@gmail.com';
const products = JSON.parse(readFileSync(new URL('./legacy-products.json', import.meta.url), 'utf8'));

let http;
if (live) {
  const G = execSync('npm root -g').toString().trim() + '/firebase-tools';
  const req = createRequire(import.meta.url);
  const { requireAuth } = req(G + '/lib/requireAuth.js');
  const { Client } = req(G + '/lib/apiv2.js');
  const acct = req(G + '/lib/auth.js').getGlobalDefaultAccount();
  await requireAuth({ project: PROJECT, user: acct.user, tokens: acct.tokens });
  const c = new Client({ urlPrefix: 'https://firestore.googleapis.com', apiVersion: 'v1', auth: true });
  http = async (method, path, body) => {
    try { const r = await c.request({ method, path, body, responseType: 'json' }); return { status: r.status, body: r.body }; }
    catch (e) { return { status: e.status || e.context?.response?.statusCode || 500, body: { error: String(e.message).slice(0, 200) } }; }
  };
} else {
  const host = opt('--host') || '127.0.0.1:8085';
  http = async (method, path, body) => {
    const r = await fetch(`http://${host}/v1/${path}`, { method, headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
}

const str = v => ({ stringValue: v });
const num = v => (Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v });
const now = new Date().toISOString();

const existing = new Set();
for (const p of products) {
  const r = await http('GET', `${BASE}/consignmentProducts/${p.barcode}`);
  if (r.status === 200) existing.add(p.barcode); else if (r.status !== 404) throw new Error(`read ${p.barcode}: ${r.status}`);
}
const counter = await http('GET', `${BASE}/consignmentCounters/barcode`);
if (![200, 404].includes(counter.status)) throw new Error(`read counter: ${counter.status}`);
const last = counter.status === 200 ? Number(counter.body.fields?.last?.integerValue ?? counter.body.fields?.last?.doubleValue ?? 0) : 0;
// Highest auto sequence whose 12-digit body an imported code occupies (628100 1xxxxx ?).
const maxSeq = Math.max(0, ...products.filter(p => p.barcode.startsWith('6281001')).map(p => Number(p.barcode.slice(6, 12)) - 100000));

const writes = [];
for (const p of products) {
  if (existing.has(p.barcode)) continue;
  writes.push({
    update: {
      name: `${BASE}/consignmentProducts/${p.barcode}`,
      fields: {
        barcode: str(p.barcode), seq: num(0), legacy: { booleanValue: true }, importOrder: num(p.order),
        name: str(p.name), description: str(p.description), nameEn: str(p.nameEn), descEn: str(p.descEn), price: num(p.price),
        userId: str(uid), createdByEmail: str(email), source: str('import:invoice-image'),
        createdAt: { timestampValue: now }, importedAt: { timestampValue: now },
      },
    },
    currentDocument: { exists: false },
  });
}
if (last < maxSeq) {
  writes.push({
    update: { name: `${BASE}/consignmentCounters/barcode`, fields: { last: num(maxSeq), updatedAt: { timestampValue: now } } },
    currentDocument: counter.status === 200 ? { updateTime: counter.body.updateTime } : { exists: false },
  });
}
console.log(JSON.stringify({ target: live ? 'live' : 'emulator', alreadyPresent: existing.size, toCreate: writes.filter(w => w.update.name.includes('/consignmentProducts/')).length, counterBefore: last, counterAfter: Math.max(last, maxSeq), dryRun: dry }));
if (!dry && writes.length) {
  const r = await http('POST', `${BASE}:commit`, { writes });
  if (r.status !== 200) throw new Error(`commit failed: ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`);
  console.log(`committed ${r.body.writeResults?.length ?? 0} writes`);
}
