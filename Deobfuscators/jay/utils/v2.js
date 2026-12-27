'use strict';

const mutations={2:[129,0,2,2],5:[121,3,76,11],13:[49,5,63,1],14:[121,24,45,55],16:[32,62,104,56],18:[32,0,2,0],19:[136,1,2,1],24:[46,7,1,7],25:[76,43,110,59],38:[129,20,2,22],42:[134,8,23,8],44:[133,8,0,19],53:[134,0,2,0],54:[76,52,19,58],57:[67,2,1,306],62:[136,1,2,1],67:[136,3,8,3],75:[9,6,1,1],79:[134,5,2,5],82:[121,27,92,27],90:[55,3,1,0],91:[49,5,16,1],100:[134,6,42,6],106:[121,0,35,1],107:[35,5,3,1],108:[121,1,75,1],115:[76,4,9,8],116:[134,8,29,8],123:[129,1,2,3],125:[49,5,60,1],130:[133,3,0,14],132:[104,74,75,61]};
const branches=new Set([1,4,6,8,10,22,39,47,56,63,66,80,83,87,97,101,102,105,111,114,117]);
const returns=new Set([12,36,64,78,81,92,98,110,113]);
function e(a,b,c){return {[38]:a,[115]:b,[87]:c,[195]:0,[124]:[]};}
function f(a,b,c,d){const x=e(a,b,c);x[195]=d;return x;}
function x(proto,ctx){
  if(!proto||!Array.isArray(proto.instructions))throw Error('Missing VM2 instructions');
  const i=proto.instructions.map(q=>({...q}));
  const j=i.length;const k=new Map();
  const l=(q)=>Math.trunc(+q[124]);
  const m=q=>Math.trunc(+q[27]);
  const n=q=>Math.trunc(+q[121]);
  const o=q=>Math.trunc(+q[4]);
  const p=q=>Math.trunc(+q[144]);
  const mutation=mutations;
  function rewrite(v){
    let u=i[v],y=l(u),z=0;
    while(mutation[y]){
      if(++z>8)throw Error('Mutation chain at '+(v+1));
      const t=mutation[y];
      u={[124]:t[0],[27]:t[1],[121]:t[2],[4]:t[3],[144]:0,[90]:[],[32]:0};
      y=t[0];
    }
    i[v]=u;return u;
  }
  // The VM inserts original instructions from a separate pool into its own instruction stream.
  // Treat a delayed replacement as a jump; revisit the patched slot if control reaches it again.
  const seen=new Set();const edges=new Map();const queue=[0];let steps=0;
  while(queue.length){
    const v=queue.pop();
    if(v<0||v>=j||seen.has(v))continue;
    if(++steps>j*4+100)throw Error('VM control-flow budget exceeded');
    seen.add(v);
    let u=i[v],y=l(u),to=o(u);
    if(y===21||y===23){
      const t=ctx.extra?.[String(p(u))];
      if(!t)throw Error('Missing replacement instruction '+p(u)+' at '+(v+1));
      i[v]={...t};
      edges.set(v,[to]);
      if(to===v){seen.delete(v);queue.push(v);}else queue.push(to);
      continue;
    }
    u=rewrite(v);y=l(u);to=o(u);
    if(y===127)edges.set(v,[to]);
    else if(returns.has(y))edges.set(v,[]);
    else if(branches.has(y))edges.set(v,[v+1,to]);
    else edges.set(v,[v+1]);
    for(const dest of edges.get(v))if(!seen.has(dest))queue.push(dest);
  }
  const path=[];const reached=new Set();let at=0;let linear=true;
  while(at>=0&&at<j&&!reached.has(at)){
    reached.add(at);const u=i[at],y=l(u);
    if(y===127||((proto.instructions[at][124]===21||proto.instructions[at][124]===23)&&o(proto.instructions[at])!==at)){at=o(proto.instructions[at]);continue;}
    if(branches.has(y)){linear=false;break;}
    path.push(at);if(returns.has(y))break;at++;
  }
  const live=linear?path:[...seen].sort((a,b)=>a-b);
  const pos=new Map(live.map((v,u)=>[v,u]));
  const remap=target=>{
    if(pos.has(target))return pos.get(target);
    let at=target,limit=0;
    while(at>=0&&at<j&&limit++<j){
      if(pos.has(at))return pos.get(at);
      const u=i[at]; if(l(u)===127){at=o(u);continue;}break;
    }
    throw Error('Cannot preserve branch target '+(target+1)+' within '+j+' reachable='+live.length+' nearby='+live.filter(v=>Math.abs(v-target)<8).join(','));
  };
  const out=[];let unknown=[];
  for(const old of live){
    const u=i[old],y=l(u),A=m(u),B=n(u),C=o(u),K=p(u);
    let v;
    const jump=()=>remap(C);
    switch(y){
      case 0:v=f(19,A,C,B);break;
      case 1:v=f(63,A,C,B);break;
      case 4:v=f(14,A,C,B);break;
      case 6:v=f(64,A,C,B);break;
      case 8:v=f(47,A,C,B);break;
      case 9:v=e(32,A,0);break;
      case 10:v=f(30,A,C,0);break;
      case 11:v=e(41,A,0);break;
      case 12:case 36:v=e(7,A+1,0);break;
      case 15:v=e(46,A,C);break;
      case 22:v=f(47,A,C,B);break;
      case 26:v=f(54,A,C,B);break;
      case 27:v=e(2,A,0);break;
      case 28:v=e(65,A,Math.trunc(+u[32]));break;
      case 29:v=f(55,A,C,B);break;
      case 30:v=e(17,A,C);break;
      case 32:v=f(6,A,C,B);break;
      case 34:v=e(26,A,C);break;
      case 35:v=f(13,A,C,B);break;
      case 39:v=e(9,A,C);break;
      case 41:v=f(21,A,C,B);break;
      case 43:v=f(66,A,C,B);break;
      case 45:v=f(18,A,C,0);v[124]=u[90]||[];break;
      case 46:v=f(8,A,C,B);break;
      case 47:v=f(67,A,C,B);break;
      case 48:v=e(68,A,C);break;
      case 49:v=e(22,A,C);break;
      case 50:v=f(43,A,C,B);break;
      case 51:v=f(24,A,C,B);break;
      case 55:v=e(0,A,0);break;
      case 56:v=e(26,A,C);break;
      case 58:v=e(17,A,Math.trunc(+u[32]));break;
      case 60:v=e(83,A,C);break;
      case 61:v=f(42,A,C,B);break;
      case 63:v=f(69,A,C,B);break;
      case 64:v=e(57,A,0);break;
      case 65:v=e(70,A,B);break;
      case 66:v=e(36,A,C);break;
      case 68:v=e(37,A,C);break;
      case 69:v=e(71,A,C);break;
      case 70:v=e(25,A,0);break;
      case 72:v=f(72,A,C,B);break;
      case 73:v=e(40,A,C);break;
      case 74:case 93:case 95:v=e(73,A,0);break;
      case 76:v=f(33,A,C,B);break;
      case 77:v=f(74,A,C,B);break;
      case 78:v=e(7,A,0);break;
      case 80:v=f(75,A,C,B);break;
      case 81:v=e(62,A,0);break;
      case 83:v=f(29,A,C,B);break;
      case 84:v=e(56,A,C);break;
      case 85:v=f(76,A,C,B);break;
      case 86:v=f(77,A,C,B);break;
      case 87:v=f(12,A,C,B);break;
      case 88:v=e(5,A,0);break;
      case 89:v=e(78,A,Math.trunc(+u[32]));break;
      case 92:v=f(79,A,C,B);break;
      case 94:v=e(80,A,0);break;
      case 96:v=e(38,A,0);break;
      case 97:v=e(20,A,C);break;
      case 98:v=e(50,A,C);break;
      case 99:v=f(16,A,C,B);break;
      case 101:v=f(27,A,C,B);break;
      case 102:v=f(81,A,C,B);break;
      case 103:v=f(24,A,C,B);break;
      case 104:v=f(45,A,C,B);break;
      case 110:v=e(51,A,0);break;
      case 111:v=f(14,A,C,B);break;
      case 113:v=e(52,A,C);break;
      case 114:v=f(58,A,C,B);break;
      case 117:v=f(29,A,C,B);break;
      case 118:v=f(28,A,C,B);break;
      case 119:v=e(39,A,C);break;
      case 120:v=e(60,A,C);break;
      case 121:v=e(34,A,C);break;
      case 122:v=e(10,A,0);break;
      case 124:v=e(82,A,0);break;
      case 126:v=e(61,A,C);break;
      case 128:v=f(4,A,C,B);break;
      case 129:v=e(11,A,C);break;
      case 133:v=e(31,A,C);break;
      case 134:v=f(15,A,C,B);break;
      case 135:v=e(73,A,0);break;
      case 136:v=e(1,A,0);break;
      case 127:if(!linear){v=e(35,0,C);}break;
      default:unknown.push({pc:old+1,op:y});break;
    }
    if(!v)continue;
    if(!linear&&[9,12,14,20,27,29,30,35,36,47,58,63,64,67,69,75,81].includes(+v[38])){try{v[87]=jump()}catch(err){throw Error(err.message+" op="+y+" old="+(old+1)+" transformed="+v[38])}}
    out.push(v);
  }
  if(unknown.length)throw Error('Unsupported active VM2 opcodes: '+JSON.stringify(unknown.slice(0,10)));
  const children=(proto.children||[]).map((v)=>x(v,ctx));
  return {params:proto.params,constants:proto.constants,constantsByIndex:proto.constantsByIndex||Object.fromEntries((proto.constants||[]).map((v,i)=>[i+1,v])),instructions:out,children,info:{original:j,reachable:live.length,linear}};
}
module.exports={normalize:(a,b)=>x(a,{extra:b.extra||{}})};
