import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright-core';

const ext = resolve(process.env.TEST_EXTENSION || 'extension');
const manifest = JSON.parse(await readFile(resolve(ext, 'manifest.json'), 'utf8'));
assert.deepEqual(
  manifest.content_scripts.flatMap((s) => s.matches),
  ['https://www.bilibili.com/video/*']
);
assert.ok(!JSON.stringify(manifest).includes('chatgpt.com'));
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
  const worker = context.serviceWorkers()[0] || (await context.waitForEvent('serviceworker'));
  await worker.evaluate(() => chrome.storage.local.set({ globalListening: true }));
  await context.route('https://chatgpt.com/**', (r) =>
    r.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: '<main></main><form><textarea id="prompt-textarea"></textarea><button type=submit>发送</button></form>'
    })
  );
  const page = await context.newPage();
  await page.goto('https://chatgpt.com/c/old');
  await page.evaluate(() => {
    window.copyCalls = 0;
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: () => {
          window.copyCalls++;
        }
      }
    });
    document.querySelector('form').onsubmit = (e) => {
      e.preventDefault();
      const main = document.querySelector('main');
      for (const role of ['user', 'assistant']) {
        const row = document.createElement('div');
        row.dataset.messageAuthorRole = role;
        row.textContent =
          role === 'user' ? document.querySelector('textarea').value : '[[DRACHENOHR:LISTEN]]';
        main.append(row);
      }
    };
  });
  const before = context.pages().length;
  const editor = page.getByRole('textbox');
  await editor.fill('请看看这个视频');
  await page.getByRole('button', { name: '发送' }).click();
  await page.waitForTimeout(800);
  assert.equal(await editor.inputValue(), '请看看这个视频');
  assert.equal(await page.locator('#drachenohr-chat').count(), 0);
  assert.equal(await page.evaluate(() => window.copyCalls), 0);
  assert.equal(context.pages().length, before);
  console.log('No ChatGPT injection, marker reaction, new window, draft change or clipboard write.');
} finally {
  await context.close();
}
