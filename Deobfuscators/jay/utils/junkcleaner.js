'use strict';

const z = require('./renamer.js');
const flow = require('./flowcleaner.js');
const dead = require('./deadfields.js');
const tablecleaner = require('./tablecleaner.js');
const b = '-->> catboy hq deobfuscated this <<--';

function c(a) {
  const b = [];
  let c = 0;
  while (c < a.length) {
    const d = c;
    if (a.startsWith('--', c)) {
      c += 2;
      const e = /^\[(=*)\[/.exec(a.slice(c));
      if (e) {
        const f = ']' + e[1] + ']';
        const x = a.indexOf(f, c + e[0].length);
        c = x < 0 ? a.length : x + f.length;
      } else while (c < a.length && a[c] !== '\n') c++;
      if (a.slice(d, c).trim() !== b) b.push([d,c,'']);
      continue;
    }
    if (a[c] === '"' || a[c] === "'") {
      const e = a[c++];
      while (c < a.length) {
        if (a[c] === '\\') { c += 2; continue; }
        if (a[c++] === e) break;
      }
      continue;
    }
    if (a[c] === '[') {
      const e = /^\[(=*)\[/.exec(a.slice(c));
      if (e) {
        const f = ']' + e[1] + ']';
        const x = a.indexOf(f,c + e[0].length);
        c = x < 0 ? a.length : x + f.length;
        continue;
      }
    }
    c++;
  }
  return b;
}
function d(a,b) {
  b.sort((c,d)=>d[0]-c[0]);
  let c=a.length;
  for (const [d,e,f] of b) {
    if(e>c)continue;
    a=a.slice(0,d)+f+a.slice(e);
    c=d;
  }
  return a;
}
function e(b) {
  const c=z.tokenize(b);
  const e=new Map();
  for(const a of c)if(a.type==='id')e.set(a.value,(e.get(a.value)||0)+1);
  const f=[];
  for(let x=0;x<c.length-3;x++) {
    const g=c[x],h=c[x+1],i=c[x+2],j=c[x+3];
    if(g.value!=='local'||h.type!=='id'||i.value!=='='||e.get(h.value)!==1)continue;
    if(j.type!=='number' && !['nil','false','true'].includes(j.value))continue;
    const k=c[x+4];
    if(k && k.value!==';'&&!/[\r\n]/.test(b.slice(j.end,k.start)))continue;
    let l=j.end;
    if(k?.value===';')l=k.end;
    f.push([g.start,l,'']);
    x+=3;
  }
  return d(b,f);
}
function f(b) {
  const c=z.tokenize(b), e=[];
  for(let i=0;i<c.length-1;i++) {
    const d=c[i],f=c[i+1];
    if(d.value!=='do'||f.value!=='end')continue;
    if(!/^[\s]*$/.test(b.slice(d.end,f.start)))continue;
    const g=b.lastIndexOf('\n',d.start-1)+1;
    if(!/^[ \t]*$/.test(b.slice(g,d.start)))continue;
    const h=b.indexOf('\n',f.end);
    if(!/^[ \t;]*$/.test(b.slice(f.end,h===-1?b.length:h)))continue;
    const j=c[i-1];
    if(j && /\b(?:while|for|if|elseif|function|repeat)\b/.test(b.slice(Math.max(0,j.start-12),j.end)))continue;
    e.push([g,h===-1?f.end:h+1,'']);
    i++;
  }
  return d(b,e);
}
function x(a,options={}) {
  if(typeof a!=='string')throw TypeError('Expected Lua source');
  const k={comments:0,deadLocals:0,emptyBlocks:0,deadFunctions:0,removedLines:0,machines:0,machinesFlattened:0,statesRemoved:0,jumpsThreaded:0,tableFieldsFolded:0};
  const g=capture=>{const h=capture(a);const i=z.tokenize(h).length,j=z.tokenize(a).length;a=h;return Math.max(0,j-i);};
  if(options.comments!==false){const e=c(a);k.comments=e.length;a=d(a,e);}
  for(let i=0;i<3;i++){
    const j=g(e),m=g(f);
    k.deadLocals+=j;k.emptyBlocks+=m;
    if(!j&&!m)break;
  }
  const m=dead.clean(a);a=m.code;Object.assign(k,{...k,deadFunctions:m.stats.deadFunctions,removedLines:m.stats.removedLines});
  const n=flow.clean(a);a=n.code;Object.assign(k,{...k,...n.stats});
  const tt=tablecleaner.clean(a);a=tt.code;Object.assign(k,tt.stats);
  a=a.replace(/\n{3,}/g,'\n\n').trim();
  a=a.replace(/^-->> catboy hq deobfuscated this <<--\s*/,'');
  return {code:b+'\n'+a+'\n',stats:k};
}
module.exports={clean:x};
