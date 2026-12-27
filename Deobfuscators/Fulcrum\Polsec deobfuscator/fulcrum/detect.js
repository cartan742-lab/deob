// polsecdeobf/fulcrum/detect.js
// Erkennt Fulcrum-Samples anhand ihrer Signaturen.

/**
 * @param {string} source
 * @returns {{match: boolean, reason: string, version?: string}}
 */
function detectFulcrum(source) {
  const head = source.slice(0, 500);

  // Signatur 1: Header-Kommentar (verlässlichste)
  const hasHeader = /--\s*This file was obfuscated by Fulcrum/i.test(head);

  // Signatur 2: Setup-Loop-Pattern (Fallback wenn Header entfernt)
  const hasSetupLoop = /for\s+[a-zA-Z]+\s*=\s*\d+\s*,\s*\d+\s*,\s*-?\d+\s+do/.test(source.slice(0, 2000));

  // Signatur 3: aP/aN-Table-Init
  const hasOpcodeTable = /\b(aP|aN)\[\d+\]\s*=/.test(source.slice(0, 3000));

  // Signatur 4: RC4-like Crypto-Funktionen (cb/cc/cd/ce oder cg/ch/ci/cj)
  const hasCipherFns = /function\s*\([a-zA-Z],[a-zA-Z],[a-zA-Z]\)[\s\S]{0,500}%16777216/.test(source);

  if (hasHeader) {
    return { match: true, reason: "Fulcrum-Header gefunden", version: extractVersion(head) };
  }
  if (hasSetupLoop && hasOpcodeTable && hasCipherFns) {
    return { match: true, reason: "Fulcrum-Struktur-Match (Header fehlt)" };
  }
  if (hasSetupLoop && hasOpcodeTable) {
    return { match: true, reason: "Fulcrum-Setup-Loop + Opcode-Table (partieller Match)" };
  }

  return {
    match: false,
    reason: `Header: ${hasHeader}, SetupLoop: ${hasSetupLoop}, OpcodeTable: ${hasOpcodeTable}, Cipher: ${hasCipherFns}`,
  };
}

function extractVersion(head) {
  const m = /polsec\.net\/?([\d.]+)?/i.exec(head);
  return m && m[1] ? m[1] : "unknown";
}

module.exports = { detectFulcrum };