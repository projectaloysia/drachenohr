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
  const video = page.locator('#videoClips');
  const videoOnly = page.locator('#videoOnly');
  await page.locator('#globalListening:enabled').waitFor();
  assert.equal(await mode.isChecked(), true);
  assert.equal(await video.isChecked(), true);
  assert.equal(await videoOnly.isChecked(), false);
  assert.equal(await page.locator('select,textarea').count(), 0);
  assert.equal(await page.locator('#settings').isVisible(), false);
  assert.equal(await page.locator('#desktop').evaluate((el) => el.open), false);
  assert.equal(await page.locator('#share').isChecked(), false);
  await videoOnly.check();
  await page.waitForFunction(async () => (await chrome.storage.local.get('videoOnly')).videoOnly === true);
  await video.uncheck();
  await page.waitForFunction(async () => (await chrome.storage.local.get('videoClips')).videoClips === false);
  assert.equal(await mode.isChecked(), true);
  await page.locator('#globalListening:enabled').waitFor();
  assert.equal(await videoOnly.isDisabled(), true);
  assert.equal(await videoOnly.isChecked(), false);
  await mode.uncheck();
  await page.waitForFunction(
    async () => (await chrome.storage.local.get('globalListening')).globalListening === false
  );
  await page.reload();
  await page.locator('#globalListening:enabled').waitFor();
  assert.equal(await mode.isChecked(), false);
  assert.equal(await video.isDisabled(), true);
  assert.equal(await videoOnly.isDisabled(), true);
  await mode.check();
  await page.locator('#videoClips:enabled').waitFor();
  assert.equal(await video.isChecked(), false);
  await video.check();
  await page.locator('#videoOnly:enabled').waitFor();
  assert.equal(await videoOnly.isChecked(), true);
  await videoOnly.uncheck();
  await page.waitForFunction(async () => (await chrome.storage.local.get('videoOnly')).videoOnly === false);
  await page.locator('#desktop summary').click();
  await page.locator('#start:enabled').waitFor();
  assert.equal(await page.locator('#share').isChecked(), false);
  assert.equal(await page.locator('#key').isVisible(), false);
  assert.equal(
    (await sw.evaluate(() => chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] }))).length,
    0
  );
  console.log('WAV and WebM default on. WAV-only, WebM-only and master settings persist. Desktop capture remains idle.');
} finally {
  await context.close();
}
