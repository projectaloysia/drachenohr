import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { resolve } from 'node:path';

const ext = resolve(process.env.TEST_EXTENSION || 'extension');
const context = await chromium.launchPersistentContext('', {
  executablePath: process.env.CHROMIUM,
  channel: 'chromium',
  headless: true,
  args: [
    '--disable-extensions-except=' + ext,
    '--load-extension=' + ext,
    '--host-resolver-rules=MAP * ~NOTFOUND'
  ]
});
try {
  const sw = context.serviceWorkers()[0] || (await context.waitForEvent('serviceworker'));
  const url = new URL('popup.html', sw.url()).href;
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  await page.goto(url);
  const mode = page.locator('#globalListening');
  await page.locator('#globalListening:enabled').waitFor();
  assert.equal(await mode.isChecked(), true);
  assert.equal(await page.locator('select,textarea').count(), 0);
  assert.equal(await page.locator('#settings').isVisible(), false);
  assert.equal(await page.locator('#desktop').evaluate((el) => el.open), false);
  assert.equal(await page.locator('#share').isChecked(), false);
  await mode.uncheck();
  await page.waitForFunction(
    async () => (await chrome.storage.local.get('globalListening')).globalListening === false
  );
  await page.reload();
  await page.locator('#globalListening:enabled').waitFor();
  assert.equal(await mode.isChecked(), false);
  await mode.check();
  await page.locator('#desktop summary').click();
  await page.locator('#start:enabled').waitFor();
  assert.equal(await page.locator('#share').isChecked(), false);
  assert.equal(await page.locator('#key').isVisible(), false);
  assert.equal(
    (await sw.evaluate(() => chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] }))).length,
    0
  );
  console.log('Automatic audio defaults on, explicit opt-out sticks, desktop capture remains idle.');
} finally {
  await context.close();
}
