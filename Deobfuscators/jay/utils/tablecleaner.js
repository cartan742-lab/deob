'use strict';

const a = require('./renamer.js');

function b(s) {
  const c = s.split('\n');
  let d = 0;
  for (let e = 0; e < c.length; e++) {
    const f = /^(\s*)([a-zA-Z_]\w*(?:\.[a-zA-Z_]\w*)*)\s*=\s*\{\s*\}\s*;?\s*$/.exec(c[e]);
    if (!f) continue;
    const g = f[2].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const h = new RegExp('^\\s*' + g + '\\.([A-Za-z_]\\w*)\\s*=\\s*(.+?)\\s*;?\\s*$');
    const i = [];
    let j = e + 1;
    for (; j < c.length; j++) {
      const k = h.exec(c[j]);
      if (!k) break;
      const l = k[2];
      // Do not fold expressions with calls, table lookups or short-circuiting:
      // execution/side effects must remain in the original order.
      if (!/^(?:nil|true|false|[-+]?(?:\d+(?:\.\d*)?|\.\d+)|[A-Za-z_]\w*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')$/.test(l)) break;
      if (i.some(m => m[0] === k[1])) break;
      i.push([k[1], l]);
    }
    if (i.length < 2) continue;
    // Restrict to simple free-standing tables. Reassignment through a metatable
    // or observable alias could change property-write semantics.
    const n = f[2].split('.')[0];
    const p = a.tokenize(s);
    if (!p.some(m => m.value === n && m.type === 'id')) continue;
    c.splice(e, i.length + 1, f[1] + f[2] + ' = { ' + i.map(m => m[0] + ' = ' + m[1]).join(', ') + ' }');
    d += i.length;
  }
  return {code: c.join('\n'), stats: {tableFieldsFolded: d}};
}
module.exports = {clean: b};
