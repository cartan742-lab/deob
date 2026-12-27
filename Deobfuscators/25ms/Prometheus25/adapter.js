'use strict';

// 25ms-specific Prometheus driver. It runs only static parsing/rewriting:
// 1) accept the input by structure (VM wrapper / constant pool /
//    setmetatable anti-tamper head / operator macros), not by banner --
//    banners are stripped in the wild, and a banner alone on a payload-less
//    HttpGet loader is not a 25ms payload;
// 2) repair a truncated leading keyword (`eturn(function...`) when the
//    missing prefix is unambiguous, so the lifter can unwrap the VM;
// 3) restore this fork's emitted operator macros when present;
// 4) invoke the already vendored Prometheus VM-lifter;
// 5) run the fail-closed readability pass (keystream pool decoding,
//    member/method recovery, folding, dead locals); if it fails for any
//    reason the exact engine output is delivered instead.
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { normalize } = require('../normalize-macros');
const { cleanLuaSource } = require('./clean-output');

// The Prometheus engine is loaded lazily, per call, from the first layout
// that actually contains it (repository checkout, Docker tools tree, or an
// explicit WEAREDEVS_DIR). A missing engine must surface as a named
// ENGINE_UNAVAILABLE refusal, not a raw MODULE_NOT_FOUND at require time.
function loadEngine() {
  const candidates = [
    process.env.WEAREDEVS_DIR && path.join(process.env.WEAREDEVS_DIR, 'src'),
    process.env.TOOLS_ROOT && path.join(process.env.TOOLS_ROOT, 'WeAreDevs-Deobfuscator', 'src'),
    path.resolve(__dirname, '../../WeAreDevs-Deobfuscator/src'),
  ].filter(Boolean);
  for (const candidate of candidates) {
    try {
      const engine = require(candidate);
      if (engine && typeof engine.deobfuscate === 'function') return engine.deobfuscate;
    } catch { /* try the next installed layout */ }
  }
  throw Object.assign(new Error('prometheus-engine-unavailable'), { code: 'ENGINE_UNAVAILABLE' });
}
function loadLuaParse() {
  const searchRoots = [
    process.env.ZIGZAG_DISCORD_BOT_SRC,
    process.env.ZIGZAG_DISCORD_BOT_NODE_MODULES,
    path.resolve(__dirname, '../../DiscordBot'),
    path.resolve(__dirname, '../../../..'),
  ].filter(Boolean);
  for (const root of searchRoots) {
    try { return require(require.resolve('luaparse', { paths: [root] })); } catch { /* try the next installed layout */ }
  }
  throw Object.assign(new Error('luaparse dependency is unavailable'), { code: 'DEPENDENCY_UNAVAILABLE' });
}
const luaparse = loadLuaParse();

const MAX_INPUT_BYTES = 2 * 1024 * 1024;
const BANNER = /^\s*--\[\[[^\]]{0,256}discord\.gg\/25ms[^\]]{0,256}(?:--)?\]\]/i;
const MACRO_CALL = /\b_25ms(?:LE|GR|LEEQ|GREQ|UNEQ|EQ|NOT|LEN|OR|AND|WHILE|REPEAT|IF|ELSEIF|INDEX)\s*\(/;

// Structural acceptance. Signals are read from the head of the file, where
// every 25ms/Prometheus build puts its wrapper, pool, and anti-tamper
// prelude. A payload-less loader (banner + HttpGet + loadstring, no VM)
// matches none of the VM signals and is refused.
function classifySource(source) {
  const head = source.slice(0, 16384);
  const signals = {
    banner: BANNER.test(source),
    macros: MACRO_CALL.test(source),
    // return(function(...) ... end)(...) -- also with a truncated `eturn(`.
    wrapper: /(?:^|[^\w])(?:r?eturn|return)\s*\(\s*function\s*\(/.test(head)
      || /^\s*(?:--\[\[[\s\S]*?\]\]\s*|--[^\n]*\n\s*)*return\s*\(\s*function\s*\(/.test(head),
    // local pool = { "enc", "enc", ... } with many string constants.
    stringPool: (() => {
      const match = head.match(/local\s+[A-Za-z_]\w*\s*=\s*\{([\s\S]{0,8192})/);
      if (!match) return false;
      return (match[1].match(/"(?:[^"\\]|\\.)*"/g) || []).length >= 8;
    })(),
    // local X = setmetatable / local setmetatable-alias anti-tamper head.
    setmetatableHead: /local\s+[A-Za-z_]\w*\s*=\s*setmetatable\b/.test(head)
      || /return\s*\(\s*function\s*\([^)]*\)\s*local\s+[A-Za-z_]\w*\s*=\s*setmetatable\b/.test(head),
    // Keystream prelude: math.floor + math.random + string.char together.
    keystreamPrelude: /math\.floor/.test(head) && /math\.random/.test(head) && /string\.char/.test(head),
    // Vmify-style wrapper with a long parameter list.
    vmifyParams: /return\s*\(\s*function\s*\((?:\s*[A-Za-z_]\w*\s*,){7,}/.test(head),
  };
  const vmSignals = ['stringPool', 'setmetatableHead', 'keystreamPrelude', 'vmifyParams']
    .filter((key) => signals[key]).length;
  let accepted = false;
  let kind = 'rejected';
  if (signals.macros) { accepted = true; kind = 'operator-macros'; }
  else if (signals.wrapper && vmSignals >= 1) {
    accepted = true;
    kind = signals.banner ? 'banner+vm-structure' : 'vm-structure';
  } else if (signals.wrapper && signals.banner) { accepted = true; kind = 'banner+wrapper'; }
  return { accepted, kind, signals };
}

// A build whose first keyword lost its leading letters (`eturn(function`)
// cannot be unwrapped by the lifter and comes back as beautified VM code.
// Restore the keyword only when the truncated token is an exact suffix of
// `return`/`local`/`function` at the very start (after comments) and the
// following character fits that keyword.
function repairTruncatedKeyword(source) {
  const match = source.match(/^(\s*(?:--\[\[[\s\S]*?\]\]\s*|--[^\n]*\n\s*)*)(eturn|turn|ocal|unction)(?=[\s(])/);
  if (!match) return { source, repaired: null };
  const keyword = { eturn: 'return', turn: 'return', ocal: 'local', unction: 'function' }[match[2]];
  return {
    source: match[1] + keyword + source.slice(match[1].length + match[2].length),
    repaired: keyword,
  };
}

function validateLua(code) {
  const failures = [];
  for (const luaVersion of ['5.1', '5.3']) {
    try {
      luaparse.parse(code, { luaVersion, scope: true });
      return { valid: true, version: luaVersion, failures };
    } catch (error) {
      // Expose only parser class, never source snippets or user-controlled text.
      failures.push({ version: luaVersion, line: Number.isSafeInteger(error.line) ? error.line : null });
    }
  }
  return { valid: false, version: null, failures };
}

async function deobfuscateFile(inputPath, outputPath, reportPath) {
  inputPath = path.resolve(inputPath);
  outputPath = path.resolve(outputPath);
  if (inputPath === outputPath) throw Object.assign(new Error('input-output-path-conflict'), { code: 'PATH_CONFLICT' });
  const stat = await fs.lstat(inputPath);
  if (!stat.isFile() || stat.isSymbolicLink()) throw Object.assign(new Error('input-not-regular'), { code: 'INPUT_INVALID' });
  if (stat.size <= 0 || stat.size > MAX_INPUT_BYTES) throw Object.assign(new Error('input-size-limit'), { code: 'INPUT_LIMIT' });

  const inputBuffer = await fs.readFile(inputPath);
  const source = new TextDecoder('utf-8', { fatal: true }).decode(inputBuffer);
  const acceptance = classifySource(source);
  if (!acceptance.accepted) throw Object.assign(new Error('not-25ms-structure'), { code: 'NOT_25MS' });

  const { source: repairedSource, repaired } = repairTruncatedKeyword(source);

  let normalizedSource = repairedSource;
  let macroCalls = 0;
  let macroPass = 'not-needed';
  try {
    const normalized = normalize(repairedSource);
    normalizedSource = normalized.output;
    macroCalls = normalized.count;
    macroPass = 'applied';
  } catch {
    // Many 25ms builds have no operator macros. Fall back only for the fixed
    // "no supported calls" condition; unsafe/unknown macro forms are refused.
    macroPass = MACRO_CALL.test(repairedSource) ? 'skipped-unsupported-form' : 'absent';
  }

  const deobfuscate = loadEngine();
  const engine = deobfuscate(normalizedSource, { detect: false, name: path.basename(inputPath) });
  if (!engine || typeof engine.code !== 'string' || !engine.code.trim()) {
    throw Object.assign(new Error('prometheus-engine-empty'), { code: 'ENGINE_EMPTY' });
  }

  // Engine output is byte-oriented text carried in a JS string (one code
  // point per byte). Normalize to latin1 chars for the AST pass, then keep
  // the cleaned text only if it re-parses; otherwise deliver raw output.
  const rawCode = [...engine.code]
    .map((c) => String.fromCharCode(c.charCodeAt(0) & 0xff)).join('');
  let outputCode = rawCode;
  let clean = { status: 'skipped', rawBytes: Buffer.byteLength(rawCode, 'latin1') };
  try {
    const cleaned = cleanLuaSource(rawCode, luaparse);
    if (cleaned && cleaned.code.trim()) {
      outputCode = cleaned.code;
      clean = {
        status: 'applied',
        rawBytes: Buffer.byteLength(rawCode, 'latin1'),
        outputBytes: Buffer.byteLength(cleaned.code, 'latin1'),
        ...cleaned.stats,
      };
    }
  } catch {
    clean = { status: 'failed-raw-kept', rawBytes: Buffer.byteLength(rawCode, 'latin1') };
  }

  const validation = validateLua(outputCode);
  const stats = engine.stats || {};
  const warnings = Array.isArray(engine.warnings) ? engine.warnings.length : 0;
  const report = {
    tool: 'Prometheus25 static adapter',
    input: path.basename(inputPath),
    inputSha256: crypto.createHash('sha256').update(inputBuffer).digest('hex'),
    engine: 'WeAreDevs-Deobfuscator static Prometheus pipeline',
    acceptance: acceptance.kind,
    repairedKeyword: repaired,
    macroPass,
    macroCalls,
    outputSha256: crypto.createHash('sha256').update(Buffer.from(outputCode, 'latin1')).digest('hex'),
    vmFunctionsLifted: Number(stats['devirtualize.functions'] || 0),
    vmBlocksLifted: Number(stats['devirtualize.blocks'] || 0),
    missingEntries: Number(stats['lift.missing-entry'] || 0),
    warnings,
    clean,
    syntax: validation,
    recoveryClaim: 'not-established',
    outputPolicy: clean.status === 'applied'
      ? 'engine output after fail-closed AST readability pass (keystream pool decode, member/method recovery, folding); raw engine output kept on any failure'
      : 'exact engine output; readability pass did not apply',
  };

  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  await fs.writeFile(outputPath, outputCode, { encoding: 'latin1', mode: 0o600, flag: 'wx' });
  if (reportPath) {
    const absoluteReport = path.resolve(reportPath);
    if (absoluteReport === inputPath || absoluteReport === outputPath) {
      await fs.rm(outputPath, { force: true });
      throw Object.assign(new Error('report-path-conflict'), { code: 'PATH_CONFLICT' });
    }
    await fs.mkdir(path.dirname(absoluteReport), { recursive: true });
    await fs.writeFile(absoluteReport, `${JSON.stringify(report, null, 2)}\n`, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
  }
  return { outputPath, reportPath: reportPath ? path.resolve(reportPath) : null, report };
}

async function main(argv = process.argv.slice(2)) {
  if (argv.length < 2 || argv.length > 3) {
    throw Object.assign(new Error('usage: node adapter.js <25ms-input> <output.lua> [report.json]'), { code: 'USAGE' });
  }
  const result = await deobfuscateFile(argv[0], argv[1], argv[2]);
  process.stdout.write(`PROMETHEUS25_V1:lifted=${result.report.vmFunctionsLifted},missing=${result.report.missingEntries},syntax=${result.report.syntax.valid ? 'valid' : 'invalid'},clean=${result.report.clean.status},recovery=not-established\n`);
}

if (require.main === module) {
  main().catch((error) => {
    const allowed = new Set(['PATH_CONFLICT', 'INPUT_INVALID', 'INPUT_LIMIT', 'NOT_25MS', 'MACRO_UNSUPPORTED', 'ENGINE_EMPTY', 'ENGINE_UNAVAILABLE', 'DEPENDENCY_UNAVAILABLE', 'USAGE']);
    process.stderr.write(`PROMETHEUS25_V1:ERROR=${allowed.has(error?.code) ? error.code : 'FAILED'}\n`);
    process.exitCode = 1;
  });
}

module.exports = { deobfuscateFile, validateLua, classifySource, repairTruncatedKeyword, MAX_INPUT_BYTES };
