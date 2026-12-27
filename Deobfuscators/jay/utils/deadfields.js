'use strict';
const a=require('./renamer.js').tokenize;
function b(b){
  const c={deadFunctions:0,removedLines:0},d=b.split('\n');
  if(!/^\s*local values = \{\}/m.test(b)||/\bsetmetatable\s*\(\s*values\b/.test(b)||/\bvalues\s*\[/.test(b))return {code:b,stats:c};
  const e=a(b),f=new Map();
  for(let g=0;g<e.length-2;g++){
    if(e[g].value==='values'&&e[g+1].value==='.'&&e[g+2].type==='id'){
      const h=e[g+2].value;
      f.set(h,(f.get(h)||0)+1);
    }
  }
  for(let g=d.length-1;g>=0;g--){
    const h=/^([ \t]+)values\.([A-Za-z_]\w*)\s*=\s*function\(/.exec(d[g]);
    if(!h||f.get(h[2])!==1)continue;
    const i=h[1];let j=g+1;
    while(j<d.length&&d[j]!==i+'end')j++;
    if(j===d.length)continue;
    const k=d.slice(g,j+1).join('\n');
    if(/\bvalues\s*\.\s*\w+\s*=/.test(k.slice(k.indexOf('\n')+1)))continue;
    d.splice(g,j-g+1);c.deadFunctions++;c.removedLines+=j-g+1;
  }
  return {code:d.join('\n'),stats:c};
}
module.exports={clean:b};
