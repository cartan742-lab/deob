'use strict';
const a=require('node:fs');
const b=require('node:path');
const c=require('node:child_process');
const d=require('../utils/renamer.js').tokenize;
const e=b.join(__dirname,'..');
const f=new Set(['and','break','do','else','elseif','end','false','for','function','if','in','local','nil','not','or','repeat','return','then','true','until','while']);
for(const x of ['jay-b64.lua','jay-hex.lua']){
  const c=a.readFileSync(b.join(__dirname,x),'utf8');
  let e='',g=0;
  const h=new Map();
  for(const i of d(c)) {
    e+=c.slice(g,i.start);
    if(i.type==='id'&&i.value.length<=2&&!f.has(i.value)) {
      if(!h.has(i.value))h.set(i.value,'jq_'+h.size);
      e+=h.get(i.value);
    } else e+=c.slice(i.start,i.end);
    g=i.end;
  }
  e+=c.slice(g);
  const i=b.join(__dirname,x.replace('.lua','.renamed.lua'));
  const j=b.join(__dirname,x.replace('.lua','.out.lua'));
  a.writeFileSync(i,e);
  const k=capture(i,j);
  if(k.status!==0)throw Error('Failed '+x+': '+k.stderr+'\n'+k.stdout);
  a.unlinkSync(i);
  a.unlinkSync(j);
  for(const s of ['.ir.json','.payload.bin','.strings.txt'])a.rmSync(j+s,{force:true});
  process.stdout.write('PASS '+x+' variable-renamed bootstrap\n');
}
function capture(a,b){return c.spawnSync(process.execPath,[bPath(),a,'-o',b],{encoding:'utf8',timeout:60000,maxBuffer:8*1024*1024});}
function bPath(){return b.join(__dirname,'..','deobf.js');}
const g=require('../utils/junkcleaner.js').clean('local a = 10\nlocal b = print("visible")\ndo\nend\nprint("-- intact")');
if(g.code.includes('local a = 10')||g.code.includes('\ndo\nend')||!g.code.includes('print("-- intact")')||!g.code.includes('print("visible")'))throw Error('Cleaner regression');
process.stdout.write('PASS junkcleaner\n');
