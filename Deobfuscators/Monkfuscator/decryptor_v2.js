'use strict';

// ============================================================
//  MONKFUSCATOR V2 DEOBFUSCATOR (Level 5, neue Generation)
//  Extrahiert die Strings aus der v-Tabelle.
//  Führt KEINE VM aus (Sicherheit).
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
  } catch (e) {
    return 0;
  }
}

// Findet die v-Tabelle (Array aus Strings)
function extractStringPool(scriptText) {
  const startRegex = /local\s+v\s*=\s*\{/m;
  const startMatch = startRegex.exec(scriptText);
  if (!startMatch) return null;
  
  let depth = 1;
  let i = startMatch.index + startMatch[0].length;
  const start = i;
  
  while (i < scriptText.length && depth > 0) {
    if (scriptText[i] === '{') depth++;
    else if (scriptText[i] === '}') depth--;
    i++;
  }
  
  if (depth !== 0) return null;
  const content = scriptText.substring(start, i - 1);
  
  const strings = [];
  const strRegex = /"((?:[^"\\]|\\.)*)"/g;
  let m;
  while ((m = strRegex.exec(content)) !== null) {
    strings.push(m[1]);
  }
  return strings;
}

// Findet den Offset aus der u()-Funktion
function extractOffset(scriptText) {
  // Sucht nach: return v[u+(...)]
  const regex = /return\s+v\[u\+\(([^)]+)\)\]/;
  const match = scriptText.match(regex);
  if (match) {
    return parseLuaNumber(match[1]);
  }
  // Fallback: Sucht nach einfachem Offset
  const regex2 = /v\[u\+(\-?\d+)\]/;
  const match2 = scriptText.match(regex2);
  if (match2) {
    return parseInt(match2[1], 10);
  }
  return 0;
}

// Findet die Permutations-Paare
function extractPermutation(scriptText) {
  // Sucht nach: for u,k in ipairs({{...},{...},...}) do
  const regex = /for\s+u\s*,\s*k\s+in\s+ipairs\s*\(\s*\{((?:\{[^}]*\},?)+)\}\s*\)/;
  const match = scriptText.match(regex);
  if (!match) return [];
  
  const content = match[1];
  const pairs = [];
  const pairRegex = /\{([^}]+)\}/g;
  let pairMatch;
  while ((pairMatch = pairRegex.exec(content)) !== null) {
    const nums = pairMatch[1].split(',').map(parseLuaNumber);
    if (nums.length >= 2) {
      pairs.push([nums[0], nums[1]]);
    }
  }
  return pairs;
}

// Findet das Mapping-Alphabet (n-Tabelle)
function extractAlphabet(scriptText) {
  // Sucht nach: local n={...}
  const startRegex = /local\s+n\s*=\s*\{/m;
  const startMatch = startRegex.exec(scriptText);
  if (!startMatch) return null;
  
  let depth = 1;
  let i = startMatch.index + startMatch[0].length;
  const start = i;
  
  while (i < scriptText.length && depth > 0) {
    if (scriptText[i] === '{') depth++;
    else if (scriptText[i] === '}') depth--;
    i++;
  }
  
  if (depth !== 0) return null;
  const content = scriptText.substring(start, i - 1);
  
  // Findet Key=Value Paare
  const alphabet = {};
  const kvRegex = /([a-zA-Z0-9\+\/\=])\s*=\s*([^;,\}]+)/g;
  let m;
  while ((m = kvRegex.exec(content)) !== null) {
    const key = m[1];
    const value = parseLuaNumber(m[2]);
    alphabet[key] = value;
  }
  
  return alphabet;
}

// Base64-Decode mit permutiertem Alphabet
function customBase64Decode(str, alphabet) {
  if (!str) return '';
  
  const chars = str.split('');
  let bitBuffer = 0;
  let bitCount = 0;
  const bytes = [];
  
  for (const ch of chars) {
    if (ch === '=') break;
    const val = alphabet[ch];
    if (val === undefined) {
      // Unbekanntes Zeichen -> ignorieren
      continue;
    }
    bitBuffer = (bitBuffer << 6) | val;
    bitCount += 6;
    if (bitCount >= 8) {
      bitCount -= 8;
      bytes.push((bitBuffer >> bitCount) & 0xFF);
    }
  }
  
  // String aus Bytes bauen (UTF-8 oder Latin-1)
  try {
    return Buffer.from(bytes).toString('utf8');
  } catch (e) {
    return bytes.map(b => String.fromCharCode(b)).join('');
  }
}

// ============================================================
//  HAUPTFUNKTION
// ============================================================
function decodeMonkfuscatorV2(scriptText) {
  const debugLogs = [];
  
  // 1. String-Pool extrahieren
  const stringPool = extractStringPool(scriptText);
  if (!stringPool || stringPool.length === 0) {
    throw new Error('String-Pool (v-Tabelle) nicht gefunden. Ist das wirklich Monkfuscator V2?');
  }
  debugLogs.push('String-Pool: ' + stringPool.length + ' Strings');
  
  // 2. Offset extrahieren
  const offset = extractOffset(scriptText);
  debugLogs.push('Offset (u-Funktion): ' + offset);
  
  // 3. Permutation extrahieren
  const permutation = extractPermutation(scriptText);
  debugLogs.push('Permutation: ' + permutation.length + ' Paare');
  
  // 4. Alphabet extrahieren
  const alphabet = extractAlphabet(scriptText);
  if (!alphabet || Object.keys(alphabet).length === 0) {
    throw new Error('Mapping-Alphabet (n-Tabelle) nicht gefunden.');
  }
  debugLogs.push('Alphabet: ' + Object.keys(alphabet).length + ' Zeichen');
  
  // 5. Permutation auf den String-Pool anwenden
  let pool = [...stringPool];
  for (const [a, b] of permutation) {
    if (a >= 1 && b >= 1 && a <= pool.length && b <= pool.length) {
      const tmp = pool[a - 1];
      pool[a - 1] = pool[b - 1];
      pool[b - 1] = tmp;
    }
  }
  debugLogs.push('Permutation angewendet.');
  
  // 6. Alle Strings decodieren
  const decoded = [];
  for (let i = 0; i < pool.length; i++) {
    const original = pool[i];
    if (typeof original !== 'string') {
      decoded.push(original);
      continue;
    }
    const result = customBase64Decode(original, alphabet);
    decoded.push(result);
  }
  debugLogs.push('Alle Strings decodiert.');
  
  // 7. Lesbare Strings filtern (für die Vorschau)
  const readable = decoded.filter(s => 
    typeof s === 'string' && 
    s.length >= 3 && 
    s.length <= 200 && 
    /^[\x20-\x7E]+$/.test(s) && 
    /[a-zA-Z]/.test(s)
  );
  
  return {
    allStrings: decoded,
    readableStrings: readable,
    count: decoded.length,
    readableCount: readable.length,
    debugLogs
  };
}

module.exports = { decodeMonkfuscatorV2 };