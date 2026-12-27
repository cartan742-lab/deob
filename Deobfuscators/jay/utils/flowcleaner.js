'use strict';

function a(a) {
  const b = a.split('\n');
  const c = {machines:0,statesRemoved:0,jumpsThreaded:0,machinesFlattened:0};
  const d = /^([ \t]*)local pc = 1\s*$/;
  const e = b => b.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  for(let f=b.length-2;f>=0;f--){
    const g=d.exec(b[f]);
    if(!g||b[f+1]?.trim()!=='while true do'||b[f+1].slice(0,g[1].length)!==g[1])continue;
    const h=g[1],i=h+'  ',j=h+'    ';
    let k=f+2;
    while(k<b.length&&b[k]!==h+'end')k++;
    if(k>=b.length)continue;
    let l=[],m=null,n=null;
    for(let o=f+2;o<k;o++){
      const p=b[o];
      const q=new RegExp('^'+e(i)+'(?:if|elseif) pc == (\\d+) then$').exec(p);
      if(q){
        m={id:+q[1],lines:[]};l.push(m);continue;
      }
      if(p===i+'else return end'){n=p;continue;}
      if(!m){l=[];break;}
      m.lines.push(p);
    }
    if(!l.length||!n||l[0].id!==1||l.some((p,o)=>o>0&&p.id<=l[o-1].id))continue;
    const p=new Map(l.map(q=>[q.id,q]));
    const q=/(?:^|[^\w])pc\s*=\s*(\d+)\b/g;
    let r=false;
    for(const s of l){
      const t=s.lines.join('\n');
      if([...t.matchAll(/\bpc\s*=(?!=)\s*([^\s;]+)/g)].some(v=>!/^\d+$/.test(v[1]))){r=true;break;}
      s.targets=[];
      for(const u of t.matchAll(q))s.targets.push(+u[1]);
    }
    if(r||l.some(s=>s.targets.some(t=>!p.has(t))))continue;
    const s=new Map();
    for(const t of l)if(t.lines.length===1&&t.lines[0].trim().match(/^pc = \d+$/))s.set(t.id,+t.lines[0].trim().slice(5));
    const t=u=>{const v=new Set();while(s.has(u)&&!v.has(u)){v.add(u);u=s.get(u)}return u};
    const u=t(1);
    const v=new Map();
    for(const w of l){
      v.set(w.id,w.lines.map(z=>{
        const aa=new RegExp('^'+e(j));
        if(!aa.test(z))return z;
        return z.replace(/\bpc\s*=\s*(\d+)\b/g,(ab,ac)=>{
          const ad=t(+ac);
          if(ad!==+ac)c.jumpsThreaded++;
          return 'pc = '+ad;
        });
      }));
    }
    const w=new Set([u]);const x=[u];
    while(x.length){
      const y=x.pop();
      for(const z of v.get(y)||[]){
        const aa=/\bpc\s*=\s*(\d+)\b/g;
        for(const ab of z.matchAll(aa))if(!w.has(+ab[1])){w.add(+ab[1]);x.push(+ab[1]);}
      }
    }
    if(!w.has(u))continue;
    const y=l.filter(z=>w.has(z.id)&&!s.has(z.id));
    if(!y.length||!y.some(z=>z.id===u))continue;
    const z=new Map(y.map(aa=>[aa.id,v.get(aa.id)]));
    const aa=new Set(),ab=[];
    let ac=u,ad=true;
    while(!aa.has(ac)&&z.has(ac)){
      aa.add(ac);
      const ae=z.get(ac);
      const af=ae.length?ae[ae.length-1].trim():'';
      const ag=/^pc = (\d+)$/.exec(af);
      if(!ae.length||ae.some(ah=>{const ai=ah.trim();return /\b(?:if|for|while|repeat|function|break|goto)\b/.test(ai)&&!/^pc = \d+$/.test(ai)})||(!ag&&!/^(?:return|return\s+.*)$/.test(af))){ad=false;break;}
      const ah=ag?ae.slice(0,-1):ae;
      ab.push(...ah);
      if(!ag){ac=null;break;}
      ac=+ag[1];
    }
    if(ac!==null)ad=false;
    if(ad&&ab.length&&ab.length<300){
      b.splice(f,k-f+1,...ab);
      c.machinesFlattened++;
      c.statesRemoved+=l.length;
      c.machines++;
      continue;
    }
    if(y.length>=l.length&&c.jumpsThreaded===0)continue;
    const ae=[h+'local pc = '+u,h+'while true do'];
    for(const [af,ag] of y.entries()){
      ae.push(i+(af?'elseif':'if')+' pc == '+ag.id+' then');
      ae.push(...z.get(ag.id));
    }
    ae.push(i+'else return end',h+'end');
    b.splice(f,k-f+1,...ae);
    c.statesRemoved+=l.length-y.length;
    c.machines++;
  }
  return {code:b.join('\n'),stats:c};
}
module.exports={clean:a};
