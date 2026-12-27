const {parentPort,workerData}=require('node:worker_threads');
const fs=require('node:fs');const {pathToFileURL}=require('node:url');
const origFetch=globalThis.fetch;
globalThis.fetch=async (url,opts)=>{
  if(String(url).startsWith('file:')){
    const p=new URL(String(url));let b=fs.readFileSync(p);
    return new Response(b,{status:200,headers:{'Content-Type':'application/wasm','Content-Length':String(b.length)}});
  }
  return origFetch(url,opts);
};
globalThis.self=globalThis;
globalThis.addEventListener=(type,fn)=>{if(type==='message')parentPort.on('message',e=>fn({data:e}));};
globalThis.postMessage=(value,transfer)=>parentPort.postMessage(value,transfer||[]);
globalThis.close=()=>process.exit(0);
(async()=>{await import(workerData.url);})();
