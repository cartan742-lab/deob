// Deobfuscators/polsecdeobf/fulcrum/decompile.js
'use strict';

async function decompileBytecode(bytecode) {
  if (!bytecode || bytecode.length === 0) {
    return { ok: false, error: 'Bytecode ist leer.' };
  }

  let decompile;
  try {
    const mod = await import('unluac-js');
    decompile = mod.decompile || mod.default?.decompile || mod.default;
  } catch (e) {
    return { ok: false, error: `unluac-js Import fehlgeschlagen: ${e.message}` };
  }

  if (typeof decompile !== 'function') {
    return { ok: false, error: 'unluac-js: decompile-Funktion nicht gefunden.' };
  }

  try {
    const source = await decompile(bytecode, {
      dialect: 'lua51',
      naming: { mode: 'heuristic' },
      parse: { stringDecodeMode: 'lossy' },
    });

    if (!source || typeof source !== 'string' || source.trim() === '') {
      return { ok: false, error: 'Decompiler gab leeren Code zurück.' };
    }

    return { ok: true, source };
  } catch (e) {
    return { ok: false, error: `unluac exception: ${e.message}` };
  }
}

module.exports = { decompileBytecode };