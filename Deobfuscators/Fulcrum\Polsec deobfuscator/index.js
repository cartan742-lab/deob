// deobf/polsecdeobf/index.js
'use strict';

const { extractBytecode } = require('./fulcrum/tracer');
const { decompileBytecode } = require('./fulcrum/decompile');

function detectFulcrum(source) {
  const head = source.slice(0, 500);
  const hasHeader = /--\s*This file was obfuscated by Fulcrum/i.test(head);
  const hasSetupLoop = /for\s+[a-zA-Z]+\s*=\s*\d+\s*,\s*\d+\s*,\s*-?\d+\s+do/.test(source.slice(0, 2000));
  const hasOpcodeTable = /\b(aP|aN)\[\d+\]\s*=/.test(source.slice(0, 3000));
  const hasCipherFns = /function\s*\([a-zA-Z],[a-zA-Z],[a-zA-Z]\)[\s\S]{0,500}%16777216/.test(source);

  if (hasHeader) return { match: true, reason: 'Fulcrum-Header' };
  if (hasSetupLoop && hasOpcodeTable && hasCipherFns) return { match: true, reason: 'Fulcrum-Struktur' };
  if (hasSetupLoop && hasOpcodeTable) return { match: true, reason: 'Fulcrum-Partial' };

  return { match: false, reason: `Header=${hasHeader} Loop=${hasSetupLoop} Table=${hasOpcodeTable} Cipher=${hasCipherFns}` };
}

function cleanupDecompiled(code) {
  return code
    .replace(/-- \[unluac error\] diagnostic pseudocode:.*\n/g, '')
    .replace(/nil --\[\[ \[unluac error\] unresolved HIR expression:[^\]]*\]\]/g, '...')
    .replace(/--\[\[ \[unluac error\][^\]]*\]\]/g, '-- [Fehler beim Decompilen]')
    .replace(/local _U\d* = _U\s*\n/g, '')
    // ((x + 1234) - (x + 5678)) → (1234 - 5678)
    .replace(/\(\(([\w.]+)\s*\+\s*(\d+)\)\s*-\s*\(\1\s*\+\s*(\d+)\)\)/g,
      (_, _v, a, b) => `(${a} - ${b})`)
    // Einfache konstante Arithmetik
    .replace(/\(\s*(-?\d+)\s*([+\-*])\s*(-?\d+)\s*\)/g, (m, a, op, b) => {
      const x = parseInt(a, 10), y = parseInt(b, 10);
      const r = op === '+' ? x + y : op === '-' ? x - y : x * y;
      return `(${r})`;
    })
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

async function polsecDeobf(source) {
  if (typeof source !== 'string' || source.length < 100) {
    return { ok: false, error: 'Input leer oder zu kurz.' };
  }

  const detection = detectFulcrum(source);
  if (!detection.match) {
    return { ok: false, error: `Kein Fulcrum erkannt. (${detection.reason})` };
  }

  const trace = await extractBytecode(source);
  if (!trace.ok) {
    return { ok: false, error: `Bytecode-Extraktion fehlgeschlagen: ${trace.error}` };
  }

  const dec = await decompileBytecode(trace.bytecode);
  if (!dec.ok) {
    return { ok: false, error: `Dekompilierung fehlgeschlagen: ${dec.error}` };
  }

  const cleaned = cleanupDecompiled(dec.source);

  return {
    ok: true,
    code: cleaned,
    info: {
      originalSize: source.length,
      bytecodeSize: trace.bytecode.length,
      decompiledSize: cleaned.length,
      detection,
      trace: trace.info,
    },
  };
}

module.exports = { polsecDeobf };