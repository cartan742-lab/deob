'use strict';

const { parse } = require('./lua/parser');
const { unparse } = require('./lua/unparse');
const { Context, STEPS, run } = require('./pipeline');
const { identify } = require('./detect/prometheus');
const { extractPrometheusRust } = require('./prometheus-rust/extract');
const { liftPrometheusRust } = require('./prometheus-rust/lift');

function reportStage(options, stage) {
  if (typeof options.onStage !== 'function') return;
  try { options.onStage(stage); } catch (_) {}
}

class NotPrometheusError extends Error {
  constructor(report) {
    super(`unsupported Prometheus payload: ${report.reasons.join('; ')}`);
    this.name = 'NotPrometheusError';
    this.report = report;
  }
}

function deobfuscate(source, options = {}) {
  const name = options.name || 'chunk';
  // A UTF-8 BOM / shebang line (Windows editors, re-saved attachments)
  // is not Lua: strip it once here so detection, the Rust lifter and
  // the classic pipeline all see the same source. Without this the
  // Rust extractor accepted the file while opcode recovery failed on
  // the BOM and the user received an error-only file.
  if (typeof source === 'string') {
    if (source.charCodeAt(0) === 0xfeff) source = source.slice(1);
    if (source.startsWith('#!')) source = source.replace(/^#![^\n]*/, '');
  }
  // Prometheus-Rust (prostone4/Prometheus-Rust) emits a different VM format
  // (sharded prototype data, permuted opcodes) that the classic pipeline
  // only reformats without decoding. Route it to the static Rust-format
  // lifter; detection is structural and fail-closed (banner alone is not
  // enough), and the sample is never executed.
  let rustProbe = null;
  try { rustProbe = extractPrometheusRust(source); } catch (_) { rustProbe = null; }
  if (rustProbe && rustProbe.detected && rustProbe.proto) {
    reportStage(options, 'parsing');
    const lifted = liftPrometheusRust(source);
    reportStage(options, 'compile-decompile');
    if (!lifted.code || !lifted.code.trim()) throw new Error('empty Prometheus-Rust lift');
    return {
      code: lifted.code,
      chunk: null,
      notes: ['prometheus-rust static lift'],
      warnings: (lifted.warnings || []).map(message => ({ message: String(message) })),
      stats: {
        'devirtualize.functions': lifted.stats?.protos || 0,
        'lift.missing-entry': Array.isArray(lifted.stats?.unresolved) ? lifted.stats.unresolved.length : 0,
        'prometheus-rust.instructions': lifted.stats?.instructions || 0,
        'prometheus-rust.partial': lifted.partial ? 1 : 0,
      },
      context: null,
      detected: { prometheus: true, prometheusRust: true, partial: !!lifted.partial },
    };
  }
  if (rustProbe && rustProbe.detected && rustProbe.detection?.lineMap && !rustProbe.proto) {
    // Minify preset: no VM, only rename/minify plus a line-map comment.
    // Strip the map and let the classic beautify pipeline run.
    source = source.replace(/[ \t]*--!prom-line-map[^\n]*(?:\r?\n[ \t]*(?:--[^\n]*)?)*\s*$/, '\n');
    options = { ...options, detect: false };
  }
  let chunk = null;
  let unparsable = null;
  reportStage(options, 'parsing');
  try {
    chunk = parse(source, { name });
  } catch (error) {
    unparsable = error;
  }
  let report = null;
  if (options.detect !== false) {
    report = identify(source, chunk);
    if (!report.prometheus) throw new NotPrometheusError(report);
  }
  if (unparsable) throw unparsable;
  const context = run(chunk, options);
  reportStage(options, 'compile-decompile');
  const code = context.source();
  return {
    code,
    chunk,
    notes: context.notes,
    warnings: context.warnings,
    stats: context.stats,
    context,
    detected: report,
  };
}

module.exports = {
  deobfuscate,
  NotPrometheusError,
  identify,
  parse,
  unparse,
  run,
  Context,
  STEPS,
  ast: require('./lua/ast'),
  detect: require('./vm/detect').detect,
  liftVm: require('./vm/lift').liftVm,
};
