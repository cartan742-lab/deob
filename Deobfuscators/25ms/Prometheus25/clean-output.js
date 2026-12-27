'use strict';

// Fail-closed readability pass for Prometheus25 engine output.
//
// The engine already lifts the VM, but three general residues survive it:
//   1. The keystream string pool: a `setmetatable({}, {__index = cache})`
//      pool plus a decoder function `f(enc, key)` that fills `cache[key]`
//      and returns `key`. The lifter loses the decoder binding, so call
//      sites read `pool[(nil)("bytes", 12345)]`. The decoder's constants
//      (LCG multiplier/addend/modulus, secondary multiplier, initial
//      chaining byte) are read out of the emitted code itself and the
//      keystream is simulated statically -- no sample constants, no Lua
//      execution. A decode that does not look like text aborts the pass
//      for that pool instead of emitting garbage.
//   2. Index/call shapes the lifter leaves behind: `_ENV["print"]`,
//      `obj["Method"](obj, ...)`, `["Key"] = v` table fields.
//   3. Dead literal locals, unfolded constant arithmetic, empty-branch
//      ifs, and counter `while` loops that are numeric `for` loops.
//
// Everything is AST-based (luaparse). If parsing, transforming, printing,
// or re-parsing the result fails at any point, the caller keeps the exact
// raw engine output.

const path = require('node:path');

function loadLuaParse() {
  const roots = [
    process.env.ZIGZAG_DISCORD_BOT_SRC,
    process.env.ZIGZAG_DISCORD_BOT_NODE_MODULES,
    path.resolve(__dirname, '../../DiscordBot'),
    path.resolve(__dirname, '../../../..'),
  ].filter(Boolean);
  for (const root of roots) {
    try { return require(require.resolve('luaparse', { paths: [root] })); } catch { /* next layout */ }
  }
  return null;
}

const KEYWORDS = new Set([
  'and', 'break', 'do', 'else', 'elseif', 'end', 'false', 'for', 'function',
  'goto', 'if', 'in', 'local', 'nil', 'not', 'or', 'repeat', 'return',
  'then', 'true', 'until', 'while', 'continue', 'export', 'type',
]);
const isIdent = (s) => typeof s === 'string' && /^[A-Za-z_][A-Za-z0-9_]*$/.test(s) && !KEYWORDS.has(s);

// ---- Lua string literal bytes -------------------------------------------
// Engine output is handled as latin1 text, so one JS char == one byte.
function decodeStringRaw(raw) {
  if (!raw || raw.length < 2) return null;
  const quote = raw[0];
  if (quote === '[') { // long string [[...]] / [==[...]==]
    const open = raw.match(/^\[(=*)\[/);
    if (!open) return null;
    const close = `]${open[1]}]`;
    let body = raw.slice(open[0].length, raw.length - close.length);
    if (body.startsWith('\n')) body = body.slice(1);
    else if (body.startsWith('\r\n')) body = body.slice(2);
    return [...body].map((c) => c.charCodeAt(0) & 0xff);
  }
  if (quote !== '"' && quote !== "'") return null;
  const body = raw.slice(1, -1);
  const bytes = [];
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c !== '\\') { bytes.push(c.charCodeAt(0) & 0xff); continue; }
    const n = body[++i];
    if (n === undefined) return null;
    const simple = { a: 7, b: 8, f: 12, n: 10, r: 13, t: 9, v: 11, '\\': 92, '"': 34, "'": 39 };
    if (n in simple) { bytes.push(simple[n]); continue; }
    if (n >= '0' && n <= '9') {
      let digits = n;
      while (digits.length < 3 && body[i + 1] >= '0' && body[i + 1] <= '9') digits += body[++i];
      bytes.push(parseInt(digits, 10) & 0xff);
      continue;
    }
    if (n === 'x') {
      const hex = body.slice(i + 1, i + 3);
      if (!/^[0-9a-fA-F]{2}$/.test(hex)) return null;
      bytes.push(parseInt(hex, 16)); i += 2; continue;
    }
    if (n === 'z') { while (i + 1 < body.length && /\s/.test(body[i + 1])) i++; continue; }
    if (n === '\n') { bytes.push(10); continue; }
    return null;
  }
  return bytes;
}

function isValidUtf8(bytes) {
  for (let i = 0; i < bytes.length;) {
    const b = bytes[i];
    if (b < 0x80) { i++; continue; }
    const len = b >= 0xf0 ? 4 : b >= 0xe0 ? 3 : b >= 0xc0 ? 2 : 0;
    if (!len || i + len > bytes.length) return false;
    for (let j = 1; j < len; j++) if ((bytes[i + j] & 0xc0) !== 0x80) return false;
    i += len;
  }
  return true;
}

function encodeStringLiteral(bytes) {
  const keepUtf8 = isValidUtf8(bytes) && bytes.some((b) => b >= 0x80);
  let out = '"';
  for (const b of bytes) {
    if (b === 34) out += '\\"';
    else if (b === 92) out += '\\\\';
    else if (b === 10) out += '\\n';
    else if (b === 13) out += '\\r';
    else if (b === 9) out += '\\t';
    else if (b >= 32 && b < 127) out += String.fromCharCode(b);
    else if (b >= 128 && keepUtf8) out += String.fromCharCode(b); // latin1 byte, preserved on write
    else out += `\\${String(b).padStart(3, '0')}`;
  }
  return `${out}"`;
}

const bytesToLatin1 = (bytes) => bytes.map((b) => String.fromCharCode(b)).join('');
const latin1ToBytes = (s) => [...s].map((c) => c.charCodeAt(0) & 0xff);
function stringNode(bytes) {
  return { type: 'StringLiteral', value: bytesToLatin1(bytes), raw: encodeStringLiteral(bytes) };
}
function literalBytes(node) {
  if (!node || node.type !== 'StringLiteral') return null;
  if (typeof node.value === 'string' && node._bytes) return node._bytes;
  return decodeStringRaw(node.raw);
}

// ---- generic AST walking -------------------------------------------------
function walk(node, fn, parent = null) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) { for (const item of node) walk(item, fn, parent); return; }
  if (node.type) fn(node, parent);
  for (const key of Object.keys(node)) {
    if (key === 'loc' || key === 'range' || key === '_bytes') continue;
    const value = node[key];
    if (value && typeof value === 'object') walk(value, fn, node);
  }
}
const isNum = (n, v) => n && n.type === 'NumericLiteral' && (v === undefined || n.value === v);
const isIdentNode = (n, name) => n && n.type === 'Identifier' && (name === undefined || n.name === name);
const isBin = (n, op) => n && n.type === 'BinaryExpression' && n.operator === op;

// ---- keystream pool decoder ----------------------------------------------
// Shape (names/constants vary per build):
//   do
//     local floor, random, remove, char = ...
//     local state, aux = 0, 2
//     local charTable, bag = {}, {}
//     for i = 1, 256 do bag[i] = i end
//     repeat local k = remove(bag, random(1, #bag)); charTable[k] = char(k - 1) until #bag == 0
//     local buffer = {}
//     local function nextByte()
//       if #buffer == 0 then
//         state = (state * A + C) % M
//         repeat aux = aux * B % 257 until aux ~= 1
//         ... split a rotated 32-bit word into buffer[1..4]
//       end
//       return table.remove(buffer)
//     end
//     local cache = {}
//     pool = setmetatable({}, { __index = cache, __metatable = nil })
//     function decode(enc, key)
//       if cache[key] then else
//         buffer = {}; state = key % M; aux = key % 255 + 2
//         cache[key] = ""; local prev = P
//         for j = 1, #enc do
//           prev = (string.byte(enc, j) + nextByte() + prev) % 256
//           cache[key] = cache[key] .. charTable[prev + 1]
//         end
//       end
//       return key
//     end
//   end
function extractKeystream(block) {
  let poolName = null; let cacheName = null; let decodeName = null; let decodeFn = null;
  walk(block, (node) => {
    if (node.type === 'AssignmentStatement' && node.variables.length === 1 && node.init.length === 1) {
      const init = node.init[0];
      if (init.type === 'CallExpression' && isIdentNode(init.base, 'setmetatable')
        && init.arguments.length === 2 && init.arguments[1].type === 'TableConstructorExpression') {
        for (const field of init.arguments[1].fields) {
          if (field.type === 'TableKeyString' && field.key.name === '__index' && field.value.type === 'Identifier') {
            poolName = node.variables[0].name;
            cacheName = field.value.name;
          }
        }
      }
    }
    if (node.type === 'FunctionDeclaration' && node.identifier && node.parameters.length === 2) {
      // Candidate decoder: body mentions the cache (checked after the walk).
      decodeFn = node; decodeName = node.identifier.name;
    }
  });
  if (!poolName || !cacheName || !decodeFn) return null;

  let A = null; let C = null; let M = null; let B = null; let P = null; let prevName = null;
  let mentionsCache = false; let hasByteChain = false;
  walk(block, (node) => {
    if (isIdentNode(node, cacheName)) mentionsCache = true;
    // state = (state * A + C) % M
    if (isBin(node, '%') && isNum(node.right) && node.right.value > 2 ** 40 && isBin(node.left, '+')
      && isBin(node.left.left, '*') && isNum(node.left.left.right) && isNum(node.left.right)) {
      A = node.left.left.right.value; C = node.left.right.value; M = node.right.value;
    }
    // aux = aux * B % 257
    if (isBin(node, '%') && isNum(node.right, 257) && isBin(node.left, '*') && isNum(node.left.right)) {
      B = node.left.right.value;
    }
    // prev = (string.byte(enc, j) + nextByte() + prev) % 256
    if (node.type === 'AssignmentStatement' && node.variables.length === 1 && isBin(node.init[0], '%')
      && isNum(node.init[0].right, 256)) {
      const text = JSON.stringify(node.init[0]);
      if (text.includes('"byte"') && text.includes(`"${node.variables[0].name}"`)) {
        prevName = node.variables[0].name; hasByteChain = true;
      }
    }
  });
  if (!mentionsCache || !hasByteChain || A === null || B === null || !prevName) return null;
  walk(decodeFn, (node) => {
    if (node.type === 'LocalStatement' && node.variables.length === 1
      && node.variables[0].name === prevName && isNum(node.init[0])) P = node.init[0].value;
  });
  if (P === null) return null;
  return { poolName, cacheName, decodeName, A, C, M, B, P, block };
}

function keystreamDecode(dec, encBytes, key) {
  let state = key % dec.M;
  let aux = (key % 255) + 2;
  let buffer = [];
  let prev = dec.P;
  const nextByte = () => {
    if (buffer.length === 0) {
      state = (state * dec.A + dec.C) % dec.M;
      do { aux = (aux * dec.B) % 257; } while (aux === 1);
      const shift = aux % 32;
      const rotated = Math.floor(state / 2 ** (13 - (aux - shift) / 32)) % 4294967296 / 2 ** shift;
      const word = Math.floor((rotated % 1) * 4294967296) + Math.floor(rotated);
      const lo = word % 65536;
      const hi = (word - lo) / 65536;
      const b0 = lo % 256;
      const b1 = (lo - b0) / 256;
      const b2 = hi % 256;
      buffer = [b0, b1, b2, (hi - b2) / 256];
    }
    return buffer.pop();
  };
  const out = [];
  for (const byte of encBytes) {
    prev = (byte + nextByte() + prev) % 256;
    out.push(prev);
  }
  return out;
}

function looksLikeText(bytes) {
  if (bytes.length === 0) return true;
  let bad = 0;
  for (const b of bytes) {
    if (b === 0 || (b < 32 && b !== 9 && b !== 10 && b !== 13) || b === 127) bad++;
  }
  return bad / bytes.length <= 0.05 && (isValidUtf8(bytes) || bad === 0);
}

// ---- constant folding ------------------------------------------------------
function numNode(value) {
  if (!Number.isFinite(value)) return null;
  const raw = Number.isInteger(value) && Math.abs(value) < 1e15 ? String(value) : String(value);
  return { type: 'NumericLiteral', value, raw };
}
function boolNode(value) { return { type: 'BooleanLiteral', value, raw: String(value) }; }
function truthy(node) {
  if (!node) return null;
  if (node.type === 'NilLiteral' || (node.type === 'BooleanLiteral' && !node.value)) return false;
  if (['StringLiteral', 'NumericLiteral', 'TableConstructorExpression', 'FunctionDeclaration'].includes(node.type)) return true;
  if (node.type === 'BooleanLiteral') return true;
  return null;
}

function foldCall(node, stats) {
  const base = node.base;
  const member = base.type === 'MemberExpression' && base.base.type === 'Identifier'
    ? `${base.base.name}.${base.identifier.name}` : null;
  const args = node.arguments;
  const strArg = (i) => (args[i] ? literalBytes(args[i]) : null);
  const numArg = (i) => (isNum(args[i]) ? args[i].value : null);
  let result = null;
  if (member === 'string.char' && args.length > 0 && args.every((a) => isNum(a))) {
    result = stringNode(args.map((a) => ((Math.floor(a.value) % 256) + 256) % 256));
  } else if (member === 'string.len' && strArg(0)) {
    result = numNode(strArg(0).length);
  } else if (member === 'string.byte' && strArg(0)) {
    const bytes = strArg(0);
    const from = numArg(1) ?? 1; const to = numArg(2) ?? from;
    const picked = [];
    for (let i = from; i <= to; i++) {
      const idx = i < 0 ? bytes.length + i : i - 1;
      if (idx < 0 || idx >= bytes.length) return node;
      picked.push(numNode(bytes[idx]));
    }
    if (picked.length === 1) result = picked[0];
    else if (picked.length > 1) return node; // multi-return: keep call
  } else if (member === 'string.sub' && strArg(0) && numArg(1) !== null) {
    const bytes = strArg(0);
    let from = numArg(1); let to = numArg(2) ?? -1;
    from = from < 0 ? bytes.length + from + 1 : from;
    to = to < 0 ? bytes.length + to + 1 : to;
    from = Math.max(1, from); to = Math.min(bytes.length, to);
    result = stringNode(from > to ? [] : bytes.slice(from - 1, to));
  } else if ((member === 'string.upper' || member === 'string.lower' || member === 'string.reverse') && strArg(0)) {
    let bytes = strArg(0).slice();
    if (member === 'string.reverse') bytes.reverse();
    else bytes = bytes.map((b) => (member === 'string.upper'
      ? (b >= 97 && b <= 122 ? b - 32 : b) : (b >= 65 && b <= 90 ? b + 32 : b)));
    result = stringNode(bytes);
  } else if (member && member.startsWith('math.') && args.length === 1 && numArg(0) !== null
    && ['floor', 'ceil', 'abs', 'sqrt'].includes(member.slice(5))) {
    const v = Math[member.slice(5)](numArg(0));
    result = numNode(v);
  } else if (isIdentNode(base, 'tostring') && args.length === 1 && isNum(args[0])) {
    result = stringNode(latin1ToBytes(String(args[0].value)));
  } else if (isIdentNode(base, 'tonumber') && args.length === 1 && strArg(0)) {
    const v = Number(bytesToLatin1(strArg(0)));
    if (Number.isFinite(v)) result = numNode(v);
  }
  if (result) { stats.folded++; return result; }
  return node;
}

function foldExpr(node, stats) {
  if (node.type === 'UnaryExpression') {
    const arg = node.argument;
    if (node.operator === '-' && isNum(arg)) { stats.folded++; return numNode(-arg.value) || node; }
    if (node.operator === '#' && literalBytes(arg)) { stats.folded++; return numNode(literalBytes(arg).length); }
    if (node.operator === 'not') {
      const t = truthy(arg);
      if (t !== null) { stats.folded++; return boolNode(!t); }
      if (arg.type === 'UnaryExpression' && arg.operator === 'not') { stats.folded++; return arg.argument; }
    }
    return node;
  }
  if (node.type === 'LogicalExpression') {
    const t = truthy(node.left);
    if (t !== null) {
      stats.folded++;
      return node.operator === 'and' ? (t ? node.right : node.left) : (t ? node.left : node.right);
    }
    return node;
  }
  if (node.type !== 'BinaryExpression') return node;
  const { operator: op, left, right } = node;
  if (op === '..') {
    const lb = literalBytes(left) || (isNum(left) ? latin1ToBytes(String(left.value)) : null);
    const rb = literalBytes(right) || (isNum(right) ? latin1ToBytes(String(right.value)) : null);
    if (lb && rb) { stats.folded++; return stringNode([...lb, ...rb]); }
    return node;
  }
  if (isNum(left) && isNum(right)) {
    const a = left.value; const b = right.value;
    const arith = {
      '+': a + b, '-': a - b, '*': a * b, '/': b !== 0 ? a / b : NaN,
      '%': b !== 0 ? ((a % b) + b) % b : NaN, '^': a ** b,
    };
    if (op in arith) { const r = numNode(arith[op]); if (r) { stats.folded++; return r; } return node; }
    const cmp = { '==': a === b, '~=': a !== b, '<': a < b, '<=': a <= b, '>': a > b, '>=': a >= b };
    if (op in cmp) { stats.folded++; return boolNode(cmp[op]); }
  }
  const lb = literalBytes(left); const rb = literalBytes(right);
  if (lb && rb && (op === '==' || op === '~=')) {
    const equal = lb.length === rb.length && lb.every((v, i) => v === rb[i]);
    stats.folded++;
    return boolNode(op === '==' ? equal : !equal);
  }
  // x == nil / x ~= nil stays; identity comparisons of same identifier fold.
  if ((op === '==' || op === '~=') && left.type === 'Identifier' && right.type === 'Identifier'
    && left.name === right.name) {
    stats.folded++;
    return boolNode(op === '==');
  }
  return node;
}

// ---- printer ---------------------------------------------------------------
const PRECEDENCE = {
  or: 1, and: 2, '<': 3, '>': 3, '<=': 3, '>=': 3, '~=': 3, '==': 3,
  '..': 4, '+': 5, '-': 5, '*': 6, '/': 6, '%': 6, '^': 8,
};
const RIGHT_ASSOC = new Set(['..', '^']);

function postfixBase(node, indent) {
  const safe = ['Identifier', 'MemberExpression', 'IndexExpression', 'CallExpression', 'StringLiteral'];
  const text = printExpr(node, indent, 9);
  return safe.includes(node.type) ? text : `(${text})`;
}

function printExpr(node, indent, parentPrec = 0, isRight = false) {
  switch (node.type) {
    case 'Identifier': return node.name;
    case 'NilLiteral': return 'nil';
    case 'BooleanLiteral': return node.value ? 'true' : 'false';
    case 'NumericLiteral': return node.raw && Number(node.raw) === node.value ? node.raw : String(node.value);
    case 'StringLiteral': {
      const bytes = literalBytes(node);
      return bytes ? encodeStringLiteral(bytes) : node.raw;
    }
    case 'VarargLiteral': return '...';
    case 'MemberExpression': {
      const base = postfixBase(node.base, indent);
      return `${base}${node.indexer}${node.identifier.name}`;
    }
    case 'IndexExpression':
      return `${postfixBase(node.base, indent)}[${printExpr(node.index, indent)}]`;
    case 'CallExpression': {
      const base = postfixBase(node.base, indent);
      const args = node.arguments.map((a) => printExpr(a, indent)).join(', ');
      return `${base}(${args})`;
    }
    case 'TableConstructorExpression': {
      if (node.fields.length === 0) return '{}';
      const parts = node.fields.map((field) => {
        if (field.type === 'TableValue') return printExpr(field.value, indent + 1);
        if (field.type === 'TableKeyString') return `${field.key.name} = ${printExpr(field.value, indent + 1)}`;
        return `[${printExpr(field.key, indent + 1)}] = ${printExpr(field.value, indent + 1)}`;
      });
      const inline = `{ ${parts.join(', ')} }`;
      if (inline.length <= 100 && !inline.includes('\n')) return inline;
      const pad = '  '.repeat(indent + 1);
      return `{\n${parts.map((p) => pad + p).join(',\n')},\n${'  '.repeat(indent)}}`;
    }
    case 'FunctionDeclaration': {
      const params = node.parameters.map((p) => (p.type === 'VarargLiteral' ? '...' : p.name)).join(', ');
      const body = printBody(node.body, indent + 1);
      return `function(${params})\n${body}${body ? '\n' : ''}${'  '.repeat(indent)}end`;
    }
    case 'UnaryExpression': {
      const prec = 7;
      const inner = printExpr(node.argument, indent, prec);
      const text = node.operator === 'not' ? `not ${inner}` : `${node.operator}${inner}`;
      return prec < parentPrec ? `(${text})` : text;
    }
    case 'BinaryExpression':
    case 'LogicalExpression': {
      const prec = PRECEDENCE[node.operator] || 0;
      const left = printExpr(node.left, indent, prec, false);
      const right = printExpr(node.right, indent, prec, true);
      const text = `${left} ${node.operator} ${right}`;
      const needParens = prec < parentPrec
        || (prec === parentPrec && ((isRight && !RIGHT_ASSOC.has(node.operator))
          || (!isRight && RIGHT_ASSOC.has(node.operator))));
      return needParens ? `(${text})` : text;
    }
    default:
      throw new Error(`cannot print ${node.type}`);
  }
}

function printStmt(node, indent) {
  const pad = '  '.repeat(indent);
  switch (node.type) {
    case 'LocalStatement': {
      const vars = node.variables.map((v) => v.name).join(', ');
      return node.init.length
        ? `${pad}local ${vars} = ${node.init.map((e) => printExpr(e, indent)).join(', ')}`
        : `${pad}local ${vars}`;
    }
    case 'AssignmentStatement':
      return `${pad}${node.variables.map((v) => printExpr(v, indent)).join(', ')} = ${node.init.map((e) => printExpr(e, indent)).join(', ')}`;
    case 'CallStatement':
      return pad + printExpr(node.expression, indent);
    case 'DoStatement': {
      const body = printBody(node.body, indent + 1);
      return `${pad}do\n${body}${body ? '\n' : ''}${pad}end`;
    }
    case 'WhileStatement': {
      const body = printBody(node.body, indent + 1);
      return `${pad}while ${printExpr(node.condition, indent)} do\n${body}${body ? '\n' : ''}${pad}end`;
    }
    case 'RepeatStatement': {
      const body = printBody(node.body, indent + 1);
      return `${pad}repeat\n${body}${body ? '\n' : ''}${pad}until ${printExpr(node.condition, indent)}`;
    }
    case 'IfStatement': {
      let out = '';
      node.clauses.forEach((clause, i) => {
        const body = printBody(clause.body, indent + 1);
        if (clause.type === 'IfClause') out += `${pad}if ${printExpr(clause.condition, indent)} then\n`;
        else if (clause.type === 'ElseifClause') out += `${pad}elseif ${printExpr(clause.condition, indent)} then\n`;
        else out += `${pad}else\n`;
        out += body + (body ? '\n' : '');
        if (i === node.clauses.length - 1) out += `${pad}end`;
      });
      return out;
    }
    case 'ForNumericStatement': {
      const body = printBody(node.body, indent + 1);
      const step = node.step ? `, ${printExpr(node.step, indent)}` : '';
      return `${pad}for ${node.variable.name} = ${printExpr(node.start, indent)}, ${printExpr(node.end, indent)}${step} do\n${body}${body ? '\n' : ''}${pad}end`;
    }
    case 'ForGenericStatement': {
      const body = printBody(node.body, indent + 1);
      const vars = node.variables.map((v) => v.name).join(', ');
      return `${pad}for ${vars} in ${node.iterators.map((e) => printExpr(e, indent)).join(', ')} do\n${body}${body ? '\n' : ''}${pad}end`;
    }
    case 'FunctionDeclaration': {
      if (node.identifier) {
        const params = node.parameters.map((p) => (p.type === 'VarargLiteral' ? '...' : p.name)).join(', ');
        const body = printBody(node.body, indent + 1);
        const name = printExpr(node.identifier, indent);
        return `${pad}${node.isLocal ? 'local ' : ''}function ${name}(${params})\n${body}${body ? '\n' : ''}${pad}end`;
      }
      return pad + printExpr(node, indent);
    }
    case 'ReturnStatement':
      return node.arguments.length
        ? `${pad}return ${node.arguments.map((e) => printExpr(e, indent)).join(', ')}`
        : `${pad}return`;
    case 'BreakStatement': return `${pad}break`;
    default:
      throw new Error(`cannot print statement ${node.type}`);
  }
}

function printBody(body, indent) {
  return body.map((stmt) => printStmt(stmt, indent)).join('\n');
}

// ---- main transform ----------------------------------------------------------
function cleanOnce(code, luaparse) {
  if (!luaparse || typeof code !== 'string' || !code.trim()) return null;
  let ast = null;
  for (const luaVersion of ['5.1', '5.3']) {
    try { ast = luaparse.parse(code, { luaVersion }); break; } catch { /* try next */ }
  }
  if (!ast) return null;

  const stats = {
    folded: 0, poolDecoded: 0, poolsRemoved: 0, memberAccess: 0, methodCalls: 0,
    inlinedLocals: 0, deadLocals: 0, emptyBranches: 0, forLoops: 0, renamed: 0,
  };

  // Locate keystream pools (do-blocks anywhere in the chunk).
  const decoders = [];
  walk(ast, (node) => {
    if (node.type === 'DoStatement') {
      const dec = extractKeystream(node);
      if (dec) decoders.push(dec);
    }
  });
  const decoderByPool = new Map(decoders.map((d) => [d.poolName, d]));

  // Declaration / assignment / use census by name.
  const declCount = new Map(); const assignCount = new Map(); const useCount = new Map();
  const declaredNames = new Set();
  walk(ast, (node, parent) => {
    if (node.type === 'LocalStatement') {
      for (const v of node.variables) { declCount.set(v.name, (declCount.get(v.name) || 0) + 1); declaredNames.add(v.name); }
    }
    if (node.type === 'FunctionDeclaration') {
      for (const p of node.parameters) if (p.type === 'Identifier') {
        declCount.set(p.name, (declCount.get(p.name) || 0) + 1); declaredNames.add(p.name);
      }
      if (node.isLocal && node.identifier && node.identifier.type === 'Identifier') {
        declCount.set(node.identifier.name, (declCount.get(node.identifier.name) || 0) + 1);
        declaredNames.add(node.identifier.name);
      }
    }
    if (node.type === 'ForNumericStatement') {
      declCount.set(node.variable.name, (declCount.get(node.variable.name) || 0) + 1);
      declaredNames.add(node.variable.name);
    }
    if (node.type === 'ForGenericStatement') {
      for (const v of node.variables) { declCount.set(v.name, (declCount.get(v.name) || 0) + 1); declaredNames.add(v.name); }
    }
    if (node.type === 'AssignmentStatement') {
      for (const v of node.variables) if (v.type === 'Identifier') {
        assignCount.set(v.name, (assignCount.get(v.name) || 0) + 1);
      }
    }
    if (node.type === 'Identifier') useCount.set(node.name, (useCount.get(node.name) || 0) + 1);
  });
  const realUses = (name) => (useCount.get(name) || 0) - (declCount.get(name) || 0);

  // Literal locals to inline: single declaration, never reassigned, short.
  const inlineMap = new Map();
  walk(ast, (node) => {
    if (node.type !== 'LocalStatement' || node.variables.length !== 1 || node.init.length !== 1) return;
    const name = node.variables[0].name;
    const init = node.init[0];
    if ((declCount.get(name) || 0) !== 1 || (assignCount.get(name) || 0) > 0) return;
    if (decoderByPool.has(name)) return;
    const uses = realUses(name);
    if (uses < 1) return;
    if (init.type === 'StringLiteral') {
      const bytes = literalBytes(init);
      if (bytes && (bytes.length <= 48 || uses <= 2)) inlineMap.set(name, () => stringNode(bytes));
    } else if (init.type === 'NumericLiteral' || init.type === 'BooleanLiteral') {
      inlineMap.set(name, () => ({ ...init }));
    } else if (init.type === 'Identifier' && init.name !== name) {
      const target = init.name;
      inlineMap.set(name, () => ({ type: 'Identifier', name: target }));
    } else if (init.type === 'MemberExpression' && uses <= 3
      && !JSON.stringify(init).includes('CallExpression')) {
      const snapshot = JSON.parse(JSON.stringify(init));
      inlineMap.set(name, () => JSON.parse(JSON.stringify(snapshot)));
    }
  });

  // Evidence-based renames for register-style names with one declaration.
  const renameMap = new Map();
  const takenNames = new Set([...useCount.keys()]);
  const camel = (s) => {
    const parts = s.split(/[^A-Za-z0-9]+/).filter(Boolean);
    if (!parts.length) return null;
    const joined = parts.map((p, i) => (i === 0
      ? p[0].toLowerCase() + p.slice(1) : p[0].toUpperCase() + p.slice(1))).join('');
    return isIdent(joined) ? joined : null;
  };
  walk(ast, (node) => {
    if (node.type !== 'LocalStatement' || node.variables.length !== 1 || node.init.length !== 1) return;
    const name = node.variables[0].name;
    if (!/^[vfp]\d+$/.test(name) || (declCount.get(name) || 0) !== 1 || inlineMap.has(name)) return;
    const init = node.init[0];
    let candidate = null;
    if (init.type === 'CallExpression') {
      const callee = init.base;
      const argBytes = init.arguments[0] ? literalBytes(init.arguments[0]) : null;
      const argText = argBytes ? bytesToLatin1(argBytes) : null;
      if (argText && isIdent(argText)) {
        if (callee.type === 'MemberExpression' && callee.identifier.name === 'GetService') candidate = argText;
        else if (callee.type === 'MemberExpression' && callee.base.type === 'Identifier'
          && callee.base.name === 'Instance' && callee.identifier.name === 'new') candidate = camel(argText);
        else if (callee.type === 'MemberExpression'
          && ['FindFirstChild', 'WaitForChild', 'FindFirstChildOfClass'].includes(callee.identifier.name)) {
          candidate = camel(argText);
        }
      }
    }
    if (candidate && candidate !== name && !takenNames.has(candidate)) {
      renameMap.set(name, candidate);
      takenNames.add(candidate);
      stats.renamed++;
    }
  });

  const mapName = (name) => renameMap.get(name) || name;

  // Recursive rebuild. Declaration positions are handled by statement code,
  // never by mapExpr, so inlining/renaming cannot rewrite a binder wrongly.
  function mapExpr(node) {
    if (!node) return node;
    switch (node.type) {
      case 'Identifier': {
        if (inlineMap.has(node.name)) { stats.inlinedLocals++; return inlineMap.get(node.name)(); }
        return { type: 'Identifier', name: mapName(node.name) };
      }
      case 'StringLiteral': case 'NumericLiteral': case 'BooleanLiteral':
      case 'NilLiteral': case 'VarargLiteral':
        return { ...node };
      case 'MemberExpression':
        return {
          type: 'MemberExpression', indexer: node.indexer,
          base: mapExpr(node.base), identifier: { type: 'Identifier', name: node.identifier.name },
        };
      case 'IndexExpression': {
        // pool[(nil)("enc", key)] / pool[decode("enc", key)] -> "decoded"
        const dec = node.base.type === 'Identifier' ? decoderByPool.get(node.base.name) : null;
        if (dec && node.index.type === 'CallExpression' && node.index.arguments.length === 2) {
          const callee = node.index.base;
          const calleeOk = callee.type === 'NilLiteral'
            || (callee.type === 'Identifier' && callee.name === dec.decodeName);
          const encBytes = literalBytes(node.index.arguments[0]);
          const keyNode = node.index.arguments[1];
          if (calleeOk && encBytes && isNum(keyNode)) {
            const decoded = keystreamDecode(dec, encBytes, keyNode.value);
            if (looksLikeText(decoded)) {
              stats.poolDecoded++;
              dec.used = true;
              return stringNode(decoded);
            }
            dec.failed = true;
          }
        }
        const base = mapExpr(node.base);
        const index = mapExpr(node.index);
        const indexBytes = literalBytes(index);
        if (indexBytes) {
          const key = bytesToLatin1(indexBytes);
          if (isIdent(key)) {
            stats.memberAccess++;
            if (base.type === 'Identifier' && base.name === '_ENV' && !declaredNames.has(key)) {
              return { type: 'Identifier', name: key };
            }
            return {
              type: 'MemberExpression', indexer: '.', base,
              identifier: { type: 'Identifier', name: key },
            };
          }
        }
        return { type: 'IndexExpression', base, index };
      }
      case 'CallExpression': {
        let base = mapExpr(node.base);
        let args = node.arguments.map(mapExpr);
        // obj.Method(obj, ...) -> obj:Method(...)
        if (base.type === 'MemberExpression' && base.indexer === '.' && args.length >= 1
          && JSON.stringify(args[0]) === JSON.stringify(base.base)
          && ['Identifier', 'MemberExpression', 'IndexExpression'].includes(base.base.type)
          && !JSON.stringify(base.base).includes('CallExpression')) {
          base = { ...base, indexer: ':' };
          args = args.slice(1);
          stats.methodCalls++;
        }
        return foldCall({ type: 'CallExpression', base, arguments: args }, stats);
      }
      case 'TableConstructorExpression':
        return {
          type: 'TableConstructorExpression',
          fields: node.fields.map((field) => {
            if (field.type === 'TableValue') return { type: 'TableValue', value: mapExpr(field.value) };
            if (field.type === 'TableKeyString') {
              return {
                type: 'TableKeyString',
                key: { type: 'Identifier', name: field.key.name }, value: mapExpr(field.value),
              };
            }
            const key = mapExpr(field.key);
            const keyBytes = literalBytes(key);
            if (keyBytes && isIdent(bytesToLatin1(keyBytes))) {
              stats.memberAccess++;
              return {
                type: 'TableKeyString',
                key: { type: 'Identifier', name: bytesToLatin1(keyBytes) }, value: mapExpr(field.value),
              };
            }
            return { type: 'TableKey', key, value: mapExpr(field.value) };
          }),
        };
      case 'FunctionDeclaration':
        return {
          type: 'FunctionDeclaration', identifier: null, isLocal: false,
          parameters: node.parameters.map((p) => (p.type === 'VarargLiteral'
            ? { type: 'VarargLiteral' } : { type: 'Identifier', name: mapName(p.name) })),
          body: mapBody(node.body),
        };
      case 'UnaryExpression':
        return foldExpr({ type: 'UnaryExpression', operator: node.operator, argument: mapExpr(node.argument) }, stats);
      case 'BinaryExpression': case 'LogicalExpression':
        return foldExpr({
          type: node.type, operator: node.operator,
          left: mapExpr(node.left), right: mapExpr(node.right),
        }, stats);
      default:
        throw new Error(`unsupported expression ${node.type}`);
    }
  }

  function isPureInit(node) {
    if (!node) return true;
    if (['StringLiteral', 'NumericLiteral', 'BooleanLiteral', 'NilLiteral', 'FunctionDeclaration'].includes(node.type)) return true;
    if (node.type === 'TableConstructorExpression') {
      return node.fields.every((f) => isPureInit(f.value) && (f.type !== 'TableKey' || isPureInit(f.key)));
    }
    if (node.type === 'UnaryExpression') return isPureInit(node.argument);
    if (node.type === 'BinaryExpression' || node.type === 'LogicalExpression') {
      return isPureInit(node.left) && isPureInit(node.right);
    }
    return false;
  }

  function mapStmt(node) {
    switch (node.type) {
      case 'LocalStatement': {
        const keepVars = []; const keepInit = [];
        node.variables.forEach((variable, i) => {
          const init = node.init[i] || null;
          const dropForInline = inlineMap.has(variable.name) && node.variables.length === 1;
          const dropDead = !dropForInline && (declCount.get(variable.name) || 0) === 1
            && realUses(variable.name) <= 0 && (assignCount.get(variable.name) || 0) === 0
            && (!init || isPureInit(init)) && node.variables.length === node.init.length;
          if (dropForInline) return;
          if (dropDead) { stats.deadLocals++; return; }
          keepVars.push({ type: 'Identifier', name: mapName(variable.name) });
          if (init) keepInit.push(mapExpr(init));
        });
        if (keepVars.length === 0) return null;
        // Trailing nil inits for kept vars are preserved by length pairing;
        // if init list shrank below vars, pad with nil to keep positions.
        while (keepInit.length < keepVars.length && node.init.length >= node.variables.length) {
          keepInit.push({ type: 'NilLiteral', value: null, raw: 'nil' });
        }
        return { type: 'LocalStatement', variables: keepVars, init: keepInit };
      }
      case 'AssignmentStatement':
        return {
          type: 'AssignmentStatement',
          variables: node.variables.map((v) => (v.type === 'Identifier'
            ? { type: 'Identifier', name: mapName(v.name) } : mapExpr(v))),
          init: node.init.map(mapExpr),
        };
      case 'CallStatement':
        return { type: 'CallStatement', expression: mapExpr(node.expression) };
      case 'DoStatement': {
        const dec = decoders.find((d) => d.block === node);
        if (dec) {
          // Decoder block is dropped by mapBody once we know the pool and
          // decoder names have no surviving references; mark and keep for now.
          return { type: 'DoStatement', body: mapBody(node.body), _decoder: dec };
        }
        const body = mapBody(node.body);
        return body.length ? { type: 'DoStatement', body } : null;
      }
      case 'WhileStatement':
        return { type: 'WhileStatement', condition: mapExpr(node.condition), body: mapBody(node.body) };
      case 'RepeatStatement':
        return { type: 'RepeatStatement', condition: mapExpr(node.condition), body: mapBody(node.body) };
      case 'IfStatement': {
        let clauses = node.clauses.map((clause) => ({
          type: clause.type,
          condition: clause.condition ? mapExpr(clause.condition) : undefined,
          body: mapBody(clause.body),
        }));
        // if c then else body end -> if not c then body end (single clause pair)
        if (clauses.length === 2 && clauses[0].type === 'IfClause' && clauses[0].body.length === 0
          && clauses[1].type === 'ElseClause' && clauses[1].body.length > 0) {
          const cond = clauses[0].condition;
          const inverted = cond.type === 'UnaryExpression' && cond.operator === 'not'
            ? cond.argument
            : { type: 'UnaryExpression', operator: 'not', argument: cond };
          clauses = [{ type: 'IfClause', condition: inverted, body: clauses[1].body }];
          stats.emptyBranches++;
        }
        clauses = clauses.filter((clause, i) => !(clause.type === 'ElseClause' && clause.body.length === 0 && i > 0));
        if (clauses.length === 1 && clauses[0].body.length === 0 && truthy(clauses[0].condition) !== null) {
          return null;
        }
        return { type: 'IfStatement', clauses };
      }
      case 'ForNumericStatement':
        return {
          type: 'ForNumericStatement',
          variable: { type: 'Identifier', name: mapName(node.variable.name) },
          start: mapExpr(node.start), end: mapExpr(node.end),
          step: node.step ? mapExpr(node.step) : null, body: mapBody(node.body),
        };
      case 'ForGenericStatement':
        return {
          type: 'ForGenericStatement',
          variables: node.variables.map((v) => ({ type: 'Identifier', name: mapName(v.name) })),
          iterators: node.iterators.map(mapExpr), body: mapBody(node.body),
        };
      case 'FunctionDeclaration': {
        const mapped = mapExpr({ ...node, identifier: null });
        let identifier = null;
        if (node.identifier) {
          identifier = node.identifier.type === 'Identifier'
            ? { type: 'Identifier', name: mapName(node.identifier.name) }
            : mapExpr(node.identifier);
        }
        return { ...mapped, identifier, isLocal: node.isLocal };
      }
      case 'ReturnStatement':
        return { type: 'ReturnStatement', arguments: node.arguments.map(mapExpr) };
      case 'BreakStatement':
        return { type: 'BreakStatement' };
      default:
        throw new Error(`unsupported statement ${node.type}`);
    }
  }

  function mapBody(body) {
    const mapped = [];
    for (const stmt of body) {
      const result = mapStmt(stmt);
      if (result) mapped.push(result);
    }
    // Counter while -> numeric for, and decoder-block removal, need the
    // whole statement list, so they run here.
    const out = [];
    for (let i = 0; i < mapped.length; i++) {
      const stmt = mapped[i];
      const next = mapped[i + 1];
      if (stmt.type === 'LocalStatement' && stmt.variables.length === 1 && stmt.init.length === 1
        && next && next.type === 'WhileStatement') {
        const converted = tryNumericFor(stmt, next);
        if (converted) { out.push(converted); i++; stats.forLoops++; continue; }
      }
      out.push(stmt);
    }
    return out;
  }

  function tryNumericFor(decl, whileStmt) {
    const name = decl.variables[0].name;
    const cond = whileStmt.condition;
    if (!cond || cond.type !== 'BinaryExpression') return null;
    if (!isIdentNode(cond.left, name)) return null;
    if (!['<=', '<', '>=', '>'].includes(cond.operator)) return null;
    const body = whileStmt.body;
    if (body.length === 0) return null;
    const last = body[body.length - 1];
    if (last.type !== 'AssignmentStatement' || last.variables.length !== 1
      || !isIdentNode(last.variables[0], name) || last.init.length !== 1) return null;
    const stepExpr = last.init[0];
    let step = null;
    if (isBin(stepExpr, '+') && isIdentNode(stepExpr.left, name) && isNum(stepExpr.right)) step = stepExpr.right.value;
    else if (isBin(stepExpr, '-') && isIdentNode(stepExpr.left, name) && isNum(stepExpr.right)) step = -stepExpr.right.value;
    else if (isBin(stepExpr, '+') && isNum(stepExpr.left) && isIdentNode(stepExpr.right, name)) step = stepExpr.left.value;
    if (!step) return null;
    if ((cond.operator === '<=' || cond.operator === '<') && step < 0) return null;
    if ((cond.operator === '>=' || cond.operator === '>') && step > 0) return null;
    // The counter must not be assigned anywhere else in the body, and the
    // bound must not mention it.
    let assignedElsewhere = false;
    walk(body.slice(0, -1), (n) => {
      if (n.type === 'AssignmentStatement' && n.variables.some((v) => isIdentNode(v, name))) assignedElsewhere = true;
    });
    if (assignedElsewhere) return null;
    if (JSON.stringify(cond.right).includes(`"${name}"`)) return null;
    let end = cond.right;
    if (cond.operator === '<' && isNum(end)) end = numNode(end.value - step);
    else if (cond.operator === '>' && isNum(end)) end = numNode(end.value - step);
    else if (cond.operator === '<' || cond.operator === '>') return null; // non-numeric strict bound
    return {
      type: 'ForNumericStatement',
      variable: { type: 'Identifier', name },
      start: decl.init[0], end,
      step: step === 1 ? null : numNode(step),
      body: body.slice(0, -1),
    };
  }

  let newBody;
  try {
    newBody = mapBody(ast.body);
  } catch { return null; }

  // Drop decoder blocks whose pool/decoder names no longer appear anywhere
  // outside the block itself, plus their `local pool, decode = nil, nil`.
  for (const dec of decoders) {
    if (dec.failed) continue;
    const outside = { type: 'Chunk', body: newBody.filter((s) => s._decoder !== dec) };
    let refs = 0;
    walk(outside, (node) => {
      if (node.type === 'Identifier' && (node.name === dec.poolName || node.name === dec.decodeName)) refs++;
    });
    // The `local pool, decode = nil, nil` declaration counts as references;
    // allow exactly those binders.
    if (refs <= 2) {
      newBody = newBody.filter((s) => s._decoder !== dec);
      stats.poolsRemoved++;
      newBody = newBody.map((stmt) => {
        if (stmt.type !== 'LocalStatement') return stmt;
        const keep = stmt.variables
          .map((v, i) => ({ v, init: stmt.init[i] }))
          .filter(({ v }) => v.name !== dec.poolName && v.name !== dec.decodeName);
        if (keep.length === stmt.variables.length) return stmt;
        if (keep.length === 0) return null;
        return {
          type: 'LocalStatement',
          variables: keep.map((k) => k.v),
          init: keep.map((k) => k.init).filter(Boolean),
        };
      }).filter(Boolean);
    }
  }
  walk(newBody, (node) => { delete node._decoder; });

  let printed;
  try {
    printed = `${printBody(newBody, 0)}\n`;
  } catch { return null; }
  // Re-parse validation: a printer bug must never reach the user.
  let valid = false;
  for (const luaVersion of ['5.1', '5.3']) {
    try { luaparse.parse(printed, { luaVersion }); valid = true; break; } catch { /* next */ }
  }
  if (!valid) return null;
  return { code: printed, stats };
}

// Iterate to a fixed point (bounded): pool decoding creates string-literal
// locals that only then become inlinable, which in turn exposes member and
// method shapes. Each pass is independently fail-closed and re-validated.
function cleanLuaSource(code, luaparse = loadLuaParse()) {
  if (!luaparse) return null;
  let current = code;
  let total = null;
  for (let pass = 0; pass < 4; pass++) {
    const result = cleanOnce(current, luaparse);
    if (!result) return total ? { code: current, stats: total } : null;
    if (!total) total = { ...result.stats };
    else for (const key of Object.keys(total)) total[key] += result.stats[key] || 0;
    const changed = Object.values(result.stats).some((v) => v > 0);
    if (result.code === current || !changed) { current = result.code; break; }
    current = result.code;
  }
  return { code: current, stats: total };
}

module.exports = { cleanLuaSource, keystreamDecode, extractKeystream, decodeStringRaw };
