// Copyright © 2026 FENRIR LLC. Run with Playwright supplied by the test environment.
// Chromium runs against local files and synthetic responses only.
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const origin = 'https://staging.botdhockey.com';
async function exercise(browser, html, width, enabled) {
  const page = await browser.newPage({viewport:{width,height:900}});
  page.setDefaultTimeout(3500);
  const errors = [], calls = [];
  page.on('pageerror', e => errors.push(e.message));
  const fixture = '01234567-1111-4222-8333-123456789abc';
  await page.route('**/*', route => {
    const request = route.request();
    const {pathname, origin:host} = new URL(request.url());
    if (host !== origin) return route.abort();
    if (pathname === '/saikujo') return route.fulfill({contentType:'text/html',
      body:enabled ? html.replace('id="identity-panel" hidden','id="identity-panel"') : html});
    if (['/command-center.css','/command-center.js','/botd-logo.webp','/baku-hearth-v1.webp'].includes(pathname))
      return route.fulfill({path:'public'+pathname});
    if (pathname === '/api/bifrost/link-status' && !enabled && request.method()==='GET') {
      calls.push('status');
      return route.fulfill({json:{state:'linked'}});
    }
    if (pathname === '/api/bifrost/identity') {
      calls.push(request.method());
      if (request.method() === 'GET') return route.fulfill({json:{ok:true,state:'eligible',challenge:fixture}});
      assert.deepEqual(request.postDataJSON(), {challenge:fixture});
      return route.fulfill({json:{ok:true,state:'linked'}});
    }
    errors.push(pathname);
    return route.abort();
  });
  await page.goto(origin+'/saikujo');
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth &&
    [...document.images].every(i=>i.naturalWidth>0)));
  assert.equal(await page.isVisible('.enrollment-held'), !enabled);
  if (!enabled) {
    await page.getByText('Your adult account is linked to Yggdrasil.').waitFor();
    assert.equal(await page.isVisible('#identity-enroll'),false);
  }
  if (!enabled && process.env.ROOTS_PREVIEW) await page.screenshot({path:'/tmp/roots-'+width+'.png',fullPage:true});
  await page.click('#sit');
  const initial = await page.innerText('#pause-prompt');
  await page.click('#pause-next');
  assert.notEqual(await page.innerText('#pause-prompt'),initial);
  await page.keyboard.press('Escape');
  await page.click('#sit');
  assert.equal(await page.innerText('#pause-prompt'),initial);
  for (let i=0;i<3;i++) await page.click('#pause-next');
  assert.equal(await page.isVisible('#pause-room'),false);
  assert.equal(await page.evaluate(()=>localStorage.length+sessionStorage.length),0);
  assert.deepEqual(calls, enabled ? ['GET'] : ['status']);
  if (enabled) {
    await page.click('#identity-enroll');
    await page.click('#identity-cancel');
    assert.deepEqual(calls,['GET']);
    await page.click('#identity-check');
    await page.click('#identity-enroll');
    await page.click('#identity-accept');
    await page.getByText('Your adult account is linked to Yggdrasil.').waitFor();
    assert.deepEqual(calls,['GET','GET','POST']);
    assert.equal(await page.isVisible('#identity-accept'),false);
  }
  assert.deepEqual(errors,[]);
  await page.close();
  console.log('PASS', width, enabled ? 'synthetic consent' : 'held');
}
(async () => {
  const {SAIKUJO_HTML} = await import('../src/heimdall-pages.js');
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH || undefined});
  try {
    for (const width of [390, 1280]) for (const enabled of [false,true])
      await exercise(browser, SAIKUJO_HTML, width, enabled);
  } finally { await browser.close(); }
})().catch(e=>{ console.error(e); process.exitCode=1; });
