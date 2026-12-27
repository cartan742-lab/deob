globalThis.fetch = async (url, opts) => {
  if (String(url).startsWith('file:')) {
    const fs = await import('node:fs');
    const b = fs.readFileSync(new URL(String(url)));
    return new Response(b, {status:200,headers:{'Content-Type':'application/wasm','Content-Length':String(b.length)}});
  }
  return fetch(url, opts);
};
const mod = await import('/home/user/web/runtime/worker.js').catch(e => ({error:e}));
console.log(mod.error ? String(mod.error) : Object.keys(mod));
