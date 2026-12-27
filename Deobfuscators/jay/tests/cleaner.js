'use strict';
const a=require('node:assert/strict');
const b=require('node:fs');
const c=require('node:path');
const d=require('node:child_process');
const e=require('../utils/junkcleaner.js').clean;
const f=c.join(__dirname,'..');
const g=`local function a(x)
  local r = {[0] = x}
  local pc = 1
  while true do
    if pc == 1 then
      pc = 4
    elseif pc == 2 then
      return "dead 1"
    elseif pc == 3 then
      pc = 2
    elseif pc == 4 then
      if r[0] then pc = 6 else pc = 5 end
    elseif pc == 5 then
      return "false"
    elseif pc == 6 then
      return "true"
    else return end
  end
end
print(a(false),a(true))`;
const h=e(g);
a(!h.code.includes('dead 1'));
a(h.stats.statesRemoved>=3);
const i=c.join(__dirname,'cleaner-test.lua');
const j=c.join(__dirname,'cleaner-clean.lua');
const k=(s)=>{let l=d.spawnSync(process.env.LUA_BIN||'luatex',['--luaonly',s],{encoding:'utf8'});a.equal(l.status,0,l.stderr);return l.stdout;};
try{
  b.writeFileSync(i,g);
  b.writeFileSync(j,h.code);
  a.equal(k(i),k(j));
  const l=b.readFileSync(c.join(f,'sample2_deobfuscated.lua'),'utf8');
  const m=e(l);
  a(m.code.length<l.length);
  b.writeFileSync(j,m.code);
  const n=d.spawnSync(process.env.LUA_BIN||'luatex',['--luaonly',c.join(f,'utils','syntax.lua'),j],{encoding:'utf8'});
  a.equal(n.status,0,n.stderr);
  process.stdout.write('PASS junk cleaner flow + Lua syntax\n');
}finally {b.rmSync(i,{force:true});b.rmSync(j,{force:true});}
