import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const D = require(path.join(root, 'web', 'deobfuscator.js'));
const r = D.deobfuscate(fs.readFileSync(path.join(root, 'samples', 'user_uploads', 'obfuscated.txt'), 'utf8'));
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage();
const errors = [];
page.on('pageerror', e => errors.push(e.message));
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto(process.env.BASE_URL || 'http://127.0.0.1:8080', { waitUntil: 'load' });
const result = await page.evaluate(nestedLoader => new Promise((resolve, reject) => {
  const w = new Worker('runtime_worker.js');
  const timer = setTimeout(() => { w.terminate(); reject(new Error('timeout')); }, 45000);
  w.onmessage = e => {
    const m = e.data || {};
    if (m.type === 'found' || m.type === 'done') { clearTimeout(timer); setTimeout(() => w.terminate(), 100); resolve(m); }
  };
  w.onerror = e => { clearTimeout(timer); w.terminate(); reject(new Error(e.message || 'worker error')); };
  w.postMessage({ type: 'run', input: '', loader: '', nestedLoader });
}), r.nestedLoader);
if (result.type !== 'found' || result.source !== r.final) throw new Error('runtime mismatch ' + JSON.stringify(result));
console.log(JSON.stringify({ ok: true, type: result.type, source: result.source, label: result.label, origin: result.origin, elapsedMs: result.elapsedMs, errors }, null, 2));
await browser.close();
