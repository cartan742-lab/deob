'use strict';

// ============================================================
//  MONKFUSCATOR DEOBFUSCATOR (Dynamische Version)
//  Erkennt die Arrays anhand der Struktur, nicht der Namen.
// ============================================================

function parseLuaNumber(str) {
  str = str.trim();
  if (!str) return 0;
  if (str.startsWith('0x') || str.startsWith('0X')) return parseInt(str, 16);
  if (str.startsWith('0b') || str.startsWith('0B')) return parseInt(str.slice(2), 2);
  if (/^-?\d+$/.test(str)) return parseInt(str, 10);
  const sanitized = str.replace(/[^0-9\+\-\*\/\(\)\s%]/g, '');
  try {
    return Math.floor(Function('"use strict"; return (' + sanitized + ')')());
  } catch (e) { return 0; }
}

// Findet ALLE "local _0xNAME = ..." Deklarationen und gibt sie als Map zurück
function findAllLocals(scriptText) {
  const result = {};
  const regex = /local\s+(_0x[0-9A-Fa-f]+)\s*=\s*/g;
  let match;
  const positions = [];
  
  while ((match = regex.exec(scriptText)) !== null) {
    positions.push({ name: match[1], start: match.index, valueStart: match.index + match[0].length });
  }
  
  for (let i = 0; i < positions.length; i++) {
    const pos = positions[i];
    const end = i + 1 < positions.length ? positions[i + 1].start : scriptText.length;
    result[pos.name] = {
      value: scriptText.substring(pos.valueStart, end).trim(),
      raw: scriptText.substring(pos.start, end)
    };
  }
  
  return result;
}

// Extrahiert eine Tabelle (mit Klammer-Zählung)
function extractTableValue(content) {
  let depth = 0;
  let start = -1;
  for (let i = 0; i < content.length; i++) {
    if (content[i] === '{') {
      if (depth === 0) start = i;
      depth++;
    } else if (content[i] === '}') {
      depth--;
      if (depth === 0 && start !== -1) {
        return content.substring(start, i + 1);
      }
    }
  }
  return null;
}

// Parst eine flache Tabelle aus Zahlen
function parseSimpleTable(tableStr) {
  const inner = tableStr.substring(1, tableStr.length - 1);
  const parts = [];
  let depth = 0;
  let current = '';
  
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (ch === '(') { depth++; current += ch; }
    else if (ch === ')') { depth--; current += ch; }
    else if (ch === ',' && depth === 0) {
      if (current.trim()) parts.push(current.trim());
      current = '';
    } else { current += ch; }
  }
  if (current.trim()) parts.push(current.trim());
  
  return parts.map(parseLuaNumber);
}

// Parst eine verschachtelte Tabelle (Array von Arrays)
function parseNestedTable(tableStr) {
  const inner = tableStr.substring(1, tableStr.length - 1);
  const result = [];
  let i = 0;
  
  while (i < inner.length) {
    if (inner[i] === '{') {
      let depth = 1;
      let j = i + 1;
      while (j < inner.length && depth > 0) {
        if (inner[j] === '{') depth++;
        else if (inner[j] === '}') depth--;
        j++;
      }
      const subTable = inner.substring(i, j);
      result.push(parseSimpleTable(subTable));
      i = j;
    } else {
      i++;
    }
  }
  return result;
}

// ============================================================
//  DECODER
// ============================================================
function decodeMonkfuscator(scriptText) {
  const debugLogs = [];
  const locals = findAllLocals(scriptText);
  const localNames = Object.keys(locals);
  
  debugLogs.push('Gefundene Locals: ' + localNames.length);
  
  // Kategorisiere die Locals anhand ihrer Struktur
  let byteChunks = null;      // Nested Table (Array von Byte-Arrays)
  let chunkOrder = null;      // Simple Table (Indizes)
  let keyArray1 = null;       // Simple Table (Seed-Werte)
  let keyArray2 = null;       // Simple Table (Seed-Werte)
  let opcodeList = null;      // Simple Table (Opcode-Werte)
  let expectedChecksum = 0;
  
  // Sammle alle flachen Tabellen mit ihren Werten
  const tables = [];
  const numbers = [];
  
  for (const name of localNames) {
    const content = locals[name].value;
    
    // Prüfe ob es eine Tabelle ist
    if (content.startsWith('{')) {
      const tableStr = extractTableValue(content);
      if (tableStr) {
        // Prüfe ob verschachtelt (enthält { innerhalb)
        const inner = tableStr.substring(1, tableStr.length - 1);
        if (inner.trim().startsWith('{') || inner.includes('},{')) {
          // Verschachtelte Tabelle -> ByteChunks
          if (!byteChunks) {
            byteChunks = parseNestedTable(tableStr);
            debugLogs.push('ByteChunks (' + name + '): ' + byteChunks.length + ' chunks');
          }
        } else {
          // Flache Tabelle -> könnte chunkOrder, keyArray1, keyArray2 oder opcodeList sein
          const values = parseSimpleTable(tableStr);
          tables.push({ name, values, size: values.length });
        }
      }
    } else {
      // Einfache Zahl
      const num = parseLuaNumber(content.split(/[\s;]/)[0]);
      if (num > 1000 && expectedChecksum === 0) {
        expectedChecksum = num;
      }
    }
  }
  
  // Sortiere flache Tabellen nach Größe/Inhalt
  // - ChunkOrder: kleine Indizes (1-10), Länge 5-10
  // - KeyArrays: größere Werte, Länge 5-10
  // - OpcodeList: viele Werte (30+), enthält Opcodes (24, 61, 66, 106, 132, 173, etc.)
  
  const OPCODE_SIGNATURES = [173, 132, 24, 61, 66, 106, 116, 72, 13, 19, 181];
  
  for (const t of tables) {
    const values = t.values;
    const hasOpcodes = values.some(v => OPCODE_SIGNATURES.includes(v));
    
    if (hasOpcodes && values.length > 15) {
      opcodeList = values;
      debugLogs.push('OpcodeList (' + t.name + '): ' + values.length + ' opcodes');
    } else if (values.length >= 5 && values.length <= 10 && values.every(v => v >= 1 && v <= 20)) {
      if (!chunkOrder) {
        chunkOrder = values;
        debugLogs.push('ChunkOrder (' + t.name + '): [' + values.join(',') + ']');
      }
    } else if (values.length >= 5 && values.length <= 10) {
      if (!keyArray1) {
        keyArray1 = values;
        debugLogs.push('KeyArray1 (' + t.name + '): [' + values.join(',') + ']');
      } else if (!keyArray2) {
        keyArray2 = values;
        debugLogs.push('KeyArray2 (' + t.name + '): [' + values.join(',') + ']');
      }
    }
  }
  
  // Finde Checksumme in den local numbers (nicht in Tabellen)
  for (const name of localNames) {
    const content = locals[name].value;
    if (!content.startsWith('{') && !content.startsWith('function') && !content.startsWith('(')) {
      const num = parseLuaNumber(content.split(/[\s;]/)[0]);
      if (num > 1000) {
        expectedChecksum = num;
        debugLogs.push('Checksum (' + name + '): ' + num);
      }
    } else if (content.startsWith('(')) {
      const num = parseLuaNumber(content);
      if (num > 1000) {
        expectedChecksum = num;
        debugLogs.push('Checksum (' + name + '): ' + num);
      }
    }
  }
  
  debugLogs.push('---');
  debugLogs.push('ByteChunks: ' + (byteChunks ? byteChunks.length : 0));
  debugLogs.push('ChunkOrder: ' + (chunkOrder ? '[' + chunkOrder.join(',') + ']' : 'NICHT GEFUNDEN'));
  debugLogs.push('KeyArray1: ' + (keyArray1 ? '[' + keyArray1.join(',') + ']' : 'NICHT GEFUNDEN'));
  debugLogs.push('KeyArray2: ' + (keyArray2 ? '[' + keyArray2.join(',') + ']' : 'NICHT GEFUNDEN'));
  debugLogs.push('OpcodeList: ' + (opcodeList ? opcodeList.length + ' opcodes' : 'NICHT GEFUNDEN'));
  debugLogs.push('Checksum: ' + expectedChecksum);
  
  if (!byteChunks || !chunkOrder || !keyArray1 || !keyArray2 || !opcodeList) {
    throw new Error('Nicht alle Arrays gefunden.\n\nDEBUG:\n' + debugLogs.join('\n'));
  }
  
  let byteArray = [null];
  let byteLength = 0;
  let decryptedString = "";
  
  function xorDecode(arr, seed, len) {
    let state = seed;
    let prev = 0;
    for (let i = 1; i <= len; i++) {
      state = (state * 0x4b + 0x4a) % 65537;
      const currentByte = arr[i];
      let newVal = (currentByte - (state % 256) - prev) % 0x100;
      if (newVal < 0) newVal += 0x100;
      arr[i] = newVal;
      prev = currentByte;
    }
  }
  
  function swapDecode(arr, seed, len) {
    const swapMap = {};
    let state = seed;
    for (let i = len; i >= 2; i--) {
      state = (state * 0x4b + 0x4a) % 0x10001;
      swapMap[i] = (state % i) + 1;
    }
    for (let i = 2; i <= len; i++) {
      const swapIdx = swapMap[i];
      const tmp = arr[i];
      arr[i] = arr[swapIdx];
      arr[swapIdx] = tmp;
    }
  }
  
  let pc = 1;
  let iterations = 0;
  const MAX_ITERATIONS = 100000;
  
  while (pc <= opcodeList.length && iterations < MAX_ITERATIONS) {
    iterations++;
    const opcode = opcodeList[pc - 1];
    
    if (opcode === 173) {
      // Reset
      byteArray = [null];
      byteLength = 0;
      for (let i = 1; i <= chunkOrder.length; i++) {
        const chunkIdx = chunkOrder[i - 1] - 1;
        const chunk = byteChunks[chunkIdx];
        if (!chunk) continue;
        for (let j = 1; j <= chunk.length; j++) {
          byteLength++;
          byteArray[byteLength] = chunk[j - 1];
        }
      }
      debugLogs.push('[Reset] ' + byteLength + ' Bytes');
      pc += 1;
    } else if (opcode === 132) {
      // XOR
      const keyIdx = opcodeList[pc];
      if (keyArray1[keyIdx - 1] !== undefined) {
        xorDecode(byteArray, keyArray1[keyIdx - 1], byteLength);
        debugLogs.push('[XOR] Key ' + keyIdx);
      }
      pc += 2;
    } else if (opcode === 24) {
      // Swap
      const keyIdx = opcodeList[pc];
      if (keyArray2[keyIdx - 1] !== undefined) {
        swapDecode(byteArray, keyArray2[keyIdx - 1], byteLength);
        debugLogs.push('[Swap] Key ' + keyIdx);
      }
      pc += 2;
    } else if (opcode === 61) {
      // Checksum
      let checksum = 0;
      for (let i = 1; i <= byteLength; i++) {
        checksum = (checksum + byteArray[i] * ((i - 1) % 7 + 1)) % 65521;
      }
      debugLogs.push('[Checksum] ' + (checksum === expectedChecksum ? 'OK' : 'FAIL (calc=' + checksum + ' exp=' + expectedChecksum + ')'));
      pc += 1;
    } else if (opcode === 66) {
      // String bauen
      const chars = [];
      for (let i = 1; i <= byteLength; i++) {
        chars.push(String.fromCharCode(byteArray[i] % 256));
      }
      decryptedString = chars.join('');
      debugLogs.push('[String] ' + decryptedString.length + ' Zeichen');
      pc += 1;
    } else if (opcode === 106) {
      // loadstring - Payload!
      pc += 1;
      if (!decryptedString || decryptedString.length === 0) {
        throw new Error('loadstring erreicht, aber Payload leer.\n\nDEBUG:\n' + debugLogs.join('\n'));
      }
      return {
        code: decryptedString,
        byteCount: byteLength,
        checksumExpected: expectedChecksum,
        opcodeCount: opcodeList.length,
        debugLogs
      };
    } else if (opcode === 13 || opcode === 19) {
      pc += 2;
    } else if (opcode === 116 || opcode === 72 || opcode === 181) {
      pc += 1;
    } else {
      pc += 1;
    }
  }
  
  throw new Error('Interpreter beendet ohne loadstring.\n\nDEBUG:\n' + debugLogs.join('\n'));
}

module.exports = { decodeMonkfuscator };