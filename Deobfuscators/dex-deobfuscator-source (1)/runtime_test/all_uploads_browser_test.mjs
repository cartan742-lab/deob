import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const expected = JSON.parse(fs.readFileSync(path.join(root, 'samples', 'expected_outputs.json'), 'utf8'));
const files = Object.keys(expected);
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage();
const errors = [];
page.on('pageerror', e => errors.push('pageerror: ' + e.message));
page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
await page.goto(process.env.BASE_URL || 'http://127.0.0.1:8080', { waitUntil: 'load' });
for (const file of files) {
  await page.setInputFiles('#file', path.join(root, 'samples', 'user_uploads', file));
  await page.waitForFunction(() => document.querySelector('#status').textContent.includes('Loaded'));
  await page.click('#run');
  await page.waitForFunction(() => document.querySelector('#status').textContent.includes('Static recovery complete'), null, { timeout: 30000 });
  const out = await page.locator('#output').textContent();
  if (out !== expected[file].source) throw new Error(file + ' output differs from validated decoder result');
  const hash = await page.locator('#s-hash').textContent();
  if (hash !== expected[file].sha256) throw new Error(file + ' hash mismatch');
  console.log(`${file}: ${out.length} bytes, ${hash}`);
}
console.log('errors', JSON.stringify(errors));
await browser.close();
