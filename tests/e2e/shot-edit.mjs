import { chromium } from 'playwright-core';
import fs from 'fs';
const seed = JSON.parse(fs.readFileSync('/tmp/seed.json'));
const OUT = '/workspace/hayat-consignment-shots';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
for (const vp of [{ n: 'tablet-landscape-1280x650', w: 1280, h: 650 }, { n: 'phone-390x844', w: 390, h: 844, m: true }]) {
  const ctx = await b.newContext({ viewport: { width: vp.w, height: vp.h }, deviceScaleFactor: vp.m ? 2 : 1, isMobile: !!vp.m, hasTouch: !!vp.m });
  await ctx.addInitScript(s => { for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v); }, seed);
  const p = await ctx.newPage();
  await p.goto('http://127.0.0.1:4317/');
  await p.getByText('تجربة لوحة التحكم').click();
  await (vp.m ? p.locator('nav.fixed').getByText('التصريف', { exact: true }) : p.locator('aside').getByText('فواتير التصريف')).click();
  if (vp.m) await p.getByTestId('cn-list-item').first().click();
  await p.waitForTimeout(300);
  await p.screenshot({ path: `${OUT}/${vp.n}-edit-buttons.png`, scale: 'css' });
  console.log('vv', JSON.stringify(await p.evaluate(() => ({ s: visualViewport.scale, w: visualViewport.width, iw: innerWidth, dw: document.documentElement.clientWidth }))));
  await p.getByTestId('cn-edit-sold').click();
  await p.getByTestId('cn-edit-qty').first().fill('75'); // over what is available → clear Arabic message
  await p.getByTestId('cn-edit-error').waitFor();
  await p.waitForTimeout(200);
  await p.screenshot({ path: `${OUT}/${vp.n}-edit-sold-modal.png`, scale: 'css' });
  console.log('vv2', JSON.stringify(await p.evaluate(() => ({ s: visualViewport.scale, w: visualViewport.width, iw: innerWidth, maxR: Math.max(...[...document.querySelectorAll('body *')].map(e => e.getBoundingClientRect().right)) }))));
  const sw = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  console.log(vp.n, 'overflow px', sw, 'error:', await p.getByTestId('cn-edit-error').innerText());
  await ctx.close();
}
await b.close();
