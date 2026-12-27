import { Worker } from 'node:worker_threads';
globalThis.Worker = class {
  constructor(url) {
    this.w = new Worker('/home/user/runtime_test/node_worker_harness.cjs', { workerData: { url: String(url) } });
    this.w.on('message', data => { if (this.onmessage) this.onmessage({ data }); });
    this.w.on('error', error => { if (this.onerror) this.onerror({ error, message: error.message, preventDefault() {} }); });
  }
  postMessage(data) { this.w.postMessage(data); }
  terminate() { return this.w.terminate(); }
};
const { LuaWorker } = await import('/home/user/web/runtime/worker-api.js');
import fs from 'node:fs';
const source = fs.readFileSync(process.argv[2] || '/tmp/loader.luau', 'utf8');
const w = new LuaWorker();
let printed = [];
w.addEventListener('print', e => printed.push(e.text));
try {
  const res = await w.execute(source, {
    debugLevel: 0, optimizationLevel: 1, memoryLimitBytes: 128 * 1024 * 1024,
    interruptLimit: 1000000000, outputLimitBytes: 8 * 1024 * 1024, outputLimitEvents: 4096,
    resultLimitBytes: 8 * 1024 * 1024, resultLimitEntries: 65536
  });
  console.log(JSON.stringify({ ok: res.ok, error: res.error, values: res.values && res.values.map(v => typeof v === 'string' ? v.slice(0, 200) : v), printed }, null, 2));
} finally { w.terminate(); }
