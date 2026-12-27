# 25ms static tools

The canonical 25ms path is `Prometheus25/adapter.js`: it accepts inputs by
VM structure (wrapper, constant pool, setmetatable anti-tamper head,
keystream prelude, or operator macros) with or without a 25ms banner, rejects
payload-less loaders, repairs an unambiguous truncated leading keyword,
applies the conservative operator-macro normalizer when supported, and passes
the resulting text to the repository's static WeAreDevs/Prometheus engine.
It never runs Lua. Engine output then goes through the fail-closed AST
readability pass in `Prometheus25/clean-output.js` (keystream pool decoding,
member/method recovery, folding, inlining); on any failure the exact raw
engine output is delivered and `clean.status` in the report says so. Lift
counts and syntax status are reported separately.

The stand-alone `Prometheus25/renamer.js` is a separate optional utility. It
uses the repository's scope-aware semantic Renamer and writes only to a new
output path. ZigZag's `.rename` action uses this Renamer. It is not invoked by
the 25ms deobfuscation path, so `.25ms` delivers the adapter output described above.

```sh
node 25ms/Prometheus25/adapter.js input.lua output.lua report.json
node 25ms/Prometheus25/renamer.js input.lua renamed-copy.lua report.json
node --test 25ms/normalize-macros.test.js 25ms/Prometheus25/renamer.test.js 25ms/Prometheus25/clean-output.test.js
```

The old ZigZag-linked 25ms runtime tracer, mixed macro-repair/devirtualizer
wrapper, and legacy Python `deob-src` path have been removed. No protected
sample or output is executed. A parseable
output or positive VM-lift count does not establish complete source recovery or
behavioral equivalence. Keep raw Prometheus outputs distinct from any optional
renamed copy.
