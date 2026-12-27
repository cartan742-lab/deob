'use strict';

function d(a) {
  a=a.trim().replace(/^```(?:lua|luau)?\s*\n?/, '').replace(/\n?```\s*$/, '');
  const b=[];
  const c=/(?:[=,(]\s*)["']([A-Za-z0-9+/=]{128,})["']/g;
  let e;
  while((e=c.exec(a))) {
    const f=e[1];
    if(/^[a-fA-F0-9]+$/.test(f)&&f.length%2===0) {
      const x=Buffer.from(f,'hex');
      b.push({data:x,encoding:'hex',score:x.length});
      continue;
    }
    if(f.length%4!==0||!/^[A-Za-z0-9+/]+={0,2}$/.test(f))continue;
    const x=Buffer.from(f,'base64'),d=[];
    let a=true;
    for(let c=0;c<x.length;c++){
      if(x[c]!==255){d.push(x[c]);continue;}
      if(++c>=x.length){a=false;break;}
      const e=x[c];
      if(e===0){d.push(255);continue;}
      if(++c>=x.length){a=false;break;}
      if(d.length+e>128*1024*1024){a=false;break;}
      for(let f=0;f<e;f++)d.push(x[c]);
    }
    if(a&&d.length>128)b.push({data:Buffer.from(d),encoding:'base64-rle',score:d.length});
  }
  b.sort((a,b)=>b.score-a.score);
  return b.length?b[0]:null;
}
function e(a) {
  const b=[];
  let c=0;
  while (c<a.length) {
    let d=c;
    while (d<a.length && a[d]>=32 && a[d]<127) d++;
    if (d-c>=4) {
      const e=a.subarray(c,d).toString('utf8');
      const f=e.trim();
      if (f.length>=4) b.push({offset:c,value:f});
    }
    c=Math.max(c+1,d+1);
  }
  return b;
}
function f(a) {
  const b=e(a);
  const c=[];
  const d=new Set();
  for(const e of b) {
    if (d.has(e.value)) continue;
    d.add(e.value);
    c.push(e);
  }
  return {bytes:a.length,strings:c,stringsFound:c.length};
}
function x() {
  const a=process.argv.slice(2);
  if (!a.length||a.includes('--help')) {
    process.stdout.write('Usage: node deobf.js input.lua -o recovered.lua [--lua lua5.1.exe] [--ir file.json] [--binary file.bin] [--strings file.txt] [--clean-only]\n');
    process.stdout.write('Unpacks supported VM transports and renames recovered Lua without falsifying source recovery.\n');
    return;
  }
  const b=a.find((b,c)=>!b.startsWith('-')&&!['-o','--output','--ir','--binary','--strings','--lua','--clean-only'].includes(a[c-1]));
  if (!b) throw Error('Missing input file');
  const c=(b,c)=>a.includes(b)?a[a.indexOf(b)+1]:c;
  const x={output:c('-o',c('--output',b.replace(/\.[^.]+$/,'.deobfuscated.lua')))};
  x.source=require('node:fs').readFileSync(b,'utf8');
  if (a.includes('--clean-only') || !x.source.includes('Jayfuscator')) {
    const d=require('./utils/junkcleaner.js').clean(require('./utils/renamer.js').rename(x.source));
    require('node:fs').writeFileSync(x.output,d.code,'utf8');
    process.stdout.write('Cleaned Lua: '+x.output+' ('+JSON.stringify(d.stats)+')\n');
    return;
  }
  x.decoded=d(x.source);
  if (!x.decoded) throw Error('Unsupported Jayfuscator encoding');
  x.report=f(x.decoded.data);
  x.ir=c('--ir',x.output+'.ir.json');
  x.binary=c('--binary',x.output+'.payload.bin');
  x.strings=c('--strings',x.output+'.strings.txt');
  require('node:fs').writeFileSync(x.binary,x.decoded.data);
  require('node:fs').writeFileSync(x.strings,x.report.strings.map(a=>a.offset.toString(16).padStart(8,'0')+' '+a.value).join('\n')+'\n');
  x.tree=null;
  x.lastError='';
  x.engines=c('--lua',process.env.LUA_BIN||'').trim();
  x.engines=x.engines?[x.engines]:process.platform==='win32'?['lua5.1.exe','lua.exe']:['lua','lua5.1','luatex'];
  for(const e of x.engines) {
    x.temp=require('node:fs').mkdtempSync(require('node:path').join(require('node:os').tmpdir(),'jay_'));
    x.json=require('node:path').join(x.temp,'tree.json');
    x.decoder=require('node:path').join(__dirname,'utils','decoder.lua');
    x.argv=/\b(?:luatex|texlua)(?:\.exe)?$/i.test(e)?['--luaonly',x.decoder,b,x.json]:[x.decoder,b,x.json];
    x.run=require('node:child_process').spawnSync(e,x.argv,{encoding:'utf8',timeout:20000,maxBuffer:8*1024*1024,windowsHide:true});
    if(x.run.status===0) {
      try {x.tree=JSON.parse(require('node:fs').readFileSync(x.json,'utf8'));x.parser=e;}catch(e) {x.lastError=e.message;}
    } else x.lastError=(x.run.error?.message||x.run.stderr||'Lua parser failed').trim();
    require('node:fs').rmSync(x.temp,{recursive:true,force:true});
    if (x.tree)break;
  }
  x.data={version:'Jayfuscator V1.2.1',transport:x.decoded.encoding,...x.report};
  if (x.tree) {
    x.extra=x.tree.extra||{};
    x.state=x.tree.state||{};
    x.tree=x.tree.vm||x.tree;
    x.data.vm=x.tree;
    x.data.instructions=(function e(a) {return a.instructions.length+a.children.reduce((b,c)=>b+e(c),0);})(x.tree);
    x.data.prototypes=(function e(a) {return 1+a.children.reduce((b,c)=>b+e(c),0);})(x.tree);
  }
  require('node:fs').writeFileSync(x.ir,JSON.stringify(x.data,null,2));
  process.stdout.write('Extracted '+x.decoded.data.length+' bytes ('+x.decoded.encoding+'), '+x.report.stringsFound+' strings.\n');
  if (x.tree && x.tree.instructions[0]) {
    try {
      if ('124' in x.tree.instructions[0] && !('38' in x.tree.instructions[0])) {
        x.tree=require('./utils/v2.js').normalize(x.tree,{extra:x.extra,state:x.state});
        x.data.reduction=x.tree.info;
      }
      try {x.lua=require('./utils/optimizer.js').rebuild(x.tree);}
      catch(e) {x.lua=require('./utils/lifter.js').lift(x.tree);}
      x.cleaned=require('./utils/junkcleaner.js').clean(x.lua);
      x.lua=x.cleaned.code;
      x.lua=require('./utils/renamer.js').rename(x.lua);
      require('node:fs').writeFileSync(x.output,x.lua,'utf8');
      const a=require('node:path').join(__dirname,'utils','syntax.lua');
      const b=/\b(?:luatex|texlua)(?:\.exe)?$/i.test(x.parser)?['--luaonly',a,x.output]:[a,x.output];
      const c=require('node:child_process').spawnSync(x.parser,b,{encoding:'utf8',timeout:15000,windowsHide:true});
      if(c.status!==0){require('node:fs').rmSync(x.output,{force:true});throw Error('Generated Lua failed syntax validation: '+(c.stderr||c.error?.message||'unknown error').trim());}
      x.data.normalizedInstructions=(function e(a){return a.instructions.length+a.children.reduce((b,c)=>b+e(c),0)})(x.tree);
      x.data.normalizedPrototypes=(function e(a){return 1+a.children.reduce((b,c)=>b+e(c),0)})(x.tree);
      x.data.normalizedVm=x.tree;
      require('node:fs').writeFileSync(x.ir,JSON.stringify(x.data,null,2));
      process.stdout.write('Cleanup: '+JSON.stringify(x.cleaned.stats)+'\n');
      process.stdout.write('Recovered '+x.data.normalizedInstructions+'/'+x.data.instructions+' VM instructions in '+x.data.normalizedPrototypes+' prototypes. Syntax validated: '+x.output+'\n');
      return;
    } catch(e) {x.lastError=e.message;}
  }
  process.stderr.write('No verified source generated. VM IR, binary payload, and strings were saved. '+(x.lastError||'This opcode profile is not yet supported.')+'\n');
  process.exitCode=2;
}
try {x();}catch(a) {console.error(a.message);process.exitCode=1;}
